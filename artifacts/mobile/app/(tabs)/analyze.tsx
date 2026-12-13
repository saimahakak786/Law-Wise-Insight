import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Platform,
  Alert,
} from 'react-native';

import { useColors } from '@/hooks/useColors';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useAuth } from '@clerk/expo';
import { useApp } from '@/context/AppContext';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { fetch } from 'expo/fetch';
import * as Haptics from 'expo-haptics';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';

import UpgradeModal from '../../components/UpgradeModal';
import { exportToChamberPDF } from '@/services/pdfExport';

const VAULT_STORAGE_KEY = '@lawwise_saved_documents';

const BASE_API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  'https://law-wise-insight.onrender.com';

const FREE_LIMIT = 7;

const DOC_TYPES = [
  'Contract',
  'Judgment',
  'FIR',
  'Court Order',
  'Legal Notice',
  'Bail Application',
  'Writ Petition',
  'Charge Sheet',
  'Rent Agreement',
  'Employment Agreement',
  'Lease Agreement',
  'Sale Agreement',
  'Partnership Agreement',
  'Will',
  'Other',
];

const ANALYSIS_TYPES = [
  {
    id: 'summarize',
    label: 'Summarize',
    icon: 'align-left',
    desc: 'Plain-language overview',
  },
  {
    id: 'clause_analysis',
    label: 'Clause Breakdown',
    icon: 'list',
    desc: 'Clause-by-clause review',
  },
  {
    id: 'risk_analysis',
    label: 'Risk & Red Flags',
    icon: 'alert-triangle',
    desc: 'Identify legal vulnerabilities',
  },
  {
    id: 'full_analysis',
    label: 'Comprehensive Deep Dive',
    icon: 'zap',
    desc: 'Complete multi-layer report',
  },
  {
    id: 'key_points',
    label: 'Key Takeaways',
    icon: 'check-square',
    desc: 'Extracted vital points',
  },
  {
    id: 'legal_issues',
    label: 'Core Issues',
    icon: 'alert-circle',
    desc: 'Contested points & liabilities',
  },
  {
    id: 'relevant_sections',
    label: 'Statutes & Sections',
    icon: 'book-open',
    desc: 'Applicable laws',
  },
  {
    id: 'case_citations',
    label: 'Precedents & Citations',
    icon: 'award',
    desc: 'Relevant case law',
  },
];

type UploadMode = 'upload' | 'camera' | 'paste' | null;

function guessDocType(fileName: string): string | null {
  const lower = fileName.toLowerCase();

  if (lower.includes('contract')) return 'Contract';
  if (lower.includes('judgment') || lower.includes('judgement')) return 'Judgment';
  if (lower.includes('fir')) return 'FIR';
  if (lower.includes('order')) return 'Court Order';
  if (lower.includes('notice')) return 'Legal Notice';
  if (lower.includes('bail')) return 'Bail Application';
  if (lower.includes('writ')) return 'Writ Petition';
  if (lower.includes('charge')) return 'Charge Sheet';
  if (lower.includes('rent')) return 'Rent Agreement';
  if (lower.includes('employment')) return 'Employment Agreement';
  if (lower.includes('lease')) return 'Lease Agreement';
  if (lower.includes('sale')) return 'Sale Agreement';
  if (lower.includes('partnership')) return 'Partnership Agreement';
  if (lower.includes('will')) return 'Will';

  return null;
}

async function getErrorMessage(response: Response): Promise<string> {
  const responseText = await response.text();

  try {
    const parsed = JSON.parse(responseText);
    return (
      parsed.message ||
      parsed.error ||
      parsed.details ||
      `Request failed (${response.status})`
    );
  } catch {
    return responseText || `Request failed (${response.status})`;
  }
}

export default function AnalyzeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const { getToken } = useAuth();
  const { jurisdiction, language } = useApp();

  const [docType, setDocType] = useState('Contract');
  const [analysisType, setAnalysisType] = useState('full_analysis');
  const [docText, setDocText] = useState('');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState('');
  const [showResult, setShowResult] = useState(false);

  const scrollRef = useRef<ScrollView>(null);

  const [uploadMode, setUploadMode] = useState<UploadMode>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);

  const [isProUser, setIsProUser] = useState(false);
  const [freeUsageCount, setFreeUsageCount] = useState(0);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);

  const handleUploadDocument = async () => {
    try {
      const pickerResult = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'image/jpeg',
          'image/png',
        ],
        copyToCacheDirectory: true,
      });

      if (
        pickerResult.canceled ||
        !pickerResult.assets ||
        pickerResult.assets.length === 0
      ) {
        return;
      }

      const asset = pickerResult.assets[0];

      if (!asset?.uri) {
        throw new Error('Selected file URI is invalid.');
      }

      setIsExtracting(true);
      setUploadMode('upload');

      const token = await getToken();

      if (!token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const fileBase64 = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (!fileBase64) {
        throw new Error('Could not read the selected file.');
      }

      const response = await fetch(`${BASE_API_URL}/api/lawvise/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileBase64,
          mimeType: asset.mimeType || 'application/pdf',
          fileName: asset.name || 'uploaded_document.pdf',
          language,
        }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response));
      }

      const data = (await response.json()) as {
        extractedText?: string;
        text?: string;
      };

      const extracted = data.extractedText || data.text;

      if (!extracted || !extracted.trim()) {
        throw new Error(
          'No readable text was extracted. Please try another file or paste the text manually.'
        );
      }

      setDocText(extracted);
      setUploadedFileName(asset.name || 'Document');

      const guessed = guessDocType(asset.name || '');

      if (guessed) {
        setDocType(guessed);
      }

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );
    } catch (err: any) {
      Alert.alert(
        'Document Upload Failed',
        err?.message ||
          'Could not extract text from this document. You can paste the text manually.'
      );

      setUploadMode(null);
      setUploadedFileName(null);
    } finally {
      setIsExtracting(false);
    }
  };

  const handleTakePhoto = async () => {
    try {
      const permission =
        await ImagePicker.requestCameraPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'Permission Required',
          'Camera access is required for scanning.'
        );
        return;
      }

      const pickerResult = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        base64: true,
      });

      if (
        pickerResult.canceled ||
        !pickerResult.assets ||
        pickerResult.assets.length === 0
      ) {
        return;
      }

      const asset = pickerResult.assets[0];

      if (!asset?.uri) {
        throw new Error('Captured photo URI is invalid.');
      }

      setIsExtracting(true);
      setUploadMode('camera');

      const fileBase64 =
        asset.base64 ||
        (await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        }));

      if (!fileBase64) {
        throw new Error('Could not read the captured image.');
      }

      const token = await getToken();

      if (!token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const fileName = `scan_${Date.now()}.jpg`;

      const response = await fetch(`${BASE_API_URL}/api/lawvise/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileBase64,
          mimeType: asset.mimeType || 'image/jpeg',
          fileName,
          language,
        }),
      });

      if (!response.ok) {
        throw new Error(await getErrorMessage(response));
      }

      const data = (await response.json()) as {
        extractedText?: string;
        text?: string;
      };

      const extracted = data.extractedText || data.text;

      if (!extracted || !extracted.trim()) {
        throw new Error(
          'No readable text was found in the photograph. Please take a clearer picture.'
        );
      }

      setDocText(extracted);
      setUploadedFileName(fileName);

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );
    } catch (err: any) {
      Alert.alert(
        'Scan Failed',
        err?.message || 'Could not process the captured photo.'
      );

      setUploadMode(null);
      setUploadedFileName(null);
    } finally {
      setIsExtracting(false);
    }
  };

  const handleAnalyze = async () => {
    if (!docText.trim()) {
      Alert.alert(
        'Missing Content',
        'Please provide document text or upload a file.'
      );
      return;
    }

    if (!isProUser && freeUsageCount >= FREE_LIMIT) {
      setShowUpgradeModal(true);
      return;
    }

    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      setIsAnalyzing(true);
      setResult('');
      setShowResult(true);

      const token = await getToken();

      if (!token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const response = await fetch(`${BASE_API_URL}/api/lawvise/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          content: docText,
          documentType: docType,
          analysisType,
          jurisdiction,
          language,
        }),
      });

      if (!response.ok) {
        const message = await getErrorMessage(response);

        if (response.status === 429) {
          setShowResult(false);
          setShowUpgradeModal(true);

          throw new Error(
            message || 'Your free document analysis limit has been reached.'
          );
        }

        throw new Error(message);
      }

      const data = (await response.json()) as {
        analysis?: string;
        result?: string;
        text?: string;
        remaining?: number;
        isTester?: boolean;
      };

      const analysisOutput =
        data.analysis || data.result || data.text || '';

      if (!analysisOutput.trim()) {
        throw new Error(
          'The server returned an empty analysis. Please try again.'
        );
      }

      setResult(analysisOutput);

      if (!isProUser && !data.isTester) {
        setFreeUsageCount((previous) => previous + 1);
      }

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );

      // Save only a successfully returned analysis.
      try {
        const title = `${docType} Analysis — ${new Date().toLocaleDateString()}`;

        const newDoc = {
          id: Date.now().toString(),
          title,
          documentType: docType,
          analysisType,
          jurisdiction,
          content: analysisOutput,
          createdAt: new Date().toISOString(),
        };

        const existing = await AsyncStorage.getItem(VAULT_STORAGE_KEY);

        const parsed = existing ? JSON.parse(existing) : [];

        const documents = Array.isArray(parsed) ? parsed : [];

        await AsyncStorage.setItem(
          VAULT_STORAGE_KEY,
          JSON.stringify([newDoc, ...documents])
        );
      } catch (saveError) {
        console.log('Local document save failed:', saveError);
      }
    } catch (err: any) {
      setResult('');

      Alert.alert(
        'Analysis Failed',
        err?.message || 'Unable to complete legal document analysis.'
      );

      if (!showUpgradeModal) {
        setShowResult(false);
      }

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Error
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleExportAnalysisPDF = async () => {
    if (!result) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    const moduleLabel =
      ANALYSIS_TYPES.find((item) => item.id === analysisType)?.label ||
      'Analysis';

    await exportToChamberPDF({
      title: `${docType} - ${moduleLabel}`,
      subtitle: `Jurisdiction: ${jurisdiction.toUpperCase()} | Module: ${moduleLabel}`,
      sections: [
        {
          heading: 'Executive & Legal Analysis Report',
          content: result,
        },
        {
          heading: 'Source Document Excerpt',
          content:
            docText.slice(0, 800) +
            (docText.length > 800 ? '...' : ''),
        },
      ],
      footerNote:
        'LawVise AI Document Workspace • Legal Analysis Report',
    });
  };

  const reset = () => {
    setShowResult(false);
    setResult('');
  };

  const resetUpload = () => {
    setUploadMode(null);
    setUploadedFileName(null);
    setDocText('');
  };

  if (showResult) {
    return (
      <View
        style={[
          styles.container,
          { backgroundColor: colors.background },
        ]}
      >
        <View
          style={[
            styles.resultHeader,
            {
              paddingTop:
                insets.top + (Platform.OS === 'web' ? 40 : 16),
            },
          ]}
        >
          <Pressable onPress={reset} style={styles.backBtn}>
            <Feather
              name="arrow-left"
              size={22}
              color={colors.foreground}
            />
          </Pressable>

          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.resultTitle,
                { color: colors.foreground },
              ]}
            >
              {docType} Analysis
            </Text>

            <Text
              style={[
                styles.resultSub,
                { color: colors.mutedForeground },
              ]}
            >
              {ANALYSIS_TYPES.find(
                (item) => item.id === analysisType
              )?.label}{' '}
              ({jurisdiction})
            </Text>
          </View>

          {isAnalyzing ? (
            <ActivityIndicator color={colors.primary} />
          ) : null}
        </View>

        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 20,
            paddingBottom: insets.bottom + 40,
          }}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.reportContainer,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            {isAnalyzing && !result ? (
              <View
                style={{
                  padding: 40,
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <ActivityIndicator
                  size="large"
                  color={colors.primary}
                />

                <Text
                  style={{
                    fontFamily: 'Inter_500Medium',
                    color: colors.mutedForeground,
                    fontSize: 14,
                    textAlign: 'center',
                  }}
                >
                  AI is executing deep {jurisdiction} legal analysis...
                </Text>
              </View>
            ) : (
              <Text
                style={[
                  styles.resultText,
                  { color: colors.foreground },
                ]}
              >
                {result}
              </Text>
            )}
          </View>

          {!isAnalyzing && result ? (
            <View style={{ marginTop: 16, gap: 12 }}>
              <Pressable
                style={styles.exportPdfButton}
                onPress={handleExportAnalysisPDF}
              >
                <Feather
                  name="file-text"
                  size={16}
                  color="#C9A84C"
                />

                <Text style={styles.exportPdfText}>
                  Export Chamber PDF
                </Text>
              </Pressable>

              <View style={styles.secureBadgeRow}>
                <Feather
                  name="save"
                  size={14}
                  color={colors.success}
                />

                <Text
                  style={[
                    styles.secureBadgeText,
                    { color: colors.success },
                  ]}
                >
                  Saved on this device
                </Text>
              </View>
            </View>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
      }}
    >
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop:
            insets.top + (Platform.OS === 'web' ? 40 : 16),
          paddingBottom: insets.bottom + 120,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerContainer}>
          <Text
            style={[
              styles.screenTitle,
              { color: colors.foreground },
            ]}
          >
            AI Document Workspace
          </Text>

          <Text
            style={[
              styles.screenSub,
              { color: colors.mutedForeground },
            ]}
          >
            Advanced legal scrutiny, clause breakdown, and risk
            matrixing under{' '}
            <Text
              style={{
                fontFamily: 'Inter_700Bold',
                color: '#C9A84C',
              }}
            >
              {jurisdiction}
            </Text>
            {' '}law.
          </Text>
        </View>

        <View style={styles.sectionBlock}>
          <Text
            style={[
              styles.sectionHeaderLabel,
              { color: colors.primary },
            ]}
          >
            1. SOURCE INPUT
          </Text>

          {uploadMode !== 'paste' &&
          !docText.trim() &&
          !uploadedFileName ? (
            <View style={styles.inputOptionsGrid}>
              <Pressable
                style={[
                  styles.primaryUploadCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
                onPress={handleUploadDocument}
                disabled={isExtracting}
              >
                {isExtracting ? (
                  <View style={styles.rowCenter}>
                    <ActivityIndicator color={colors.primary} />

                    <Text
                      style={[
                        styles.extractingText,
                        { color: colors.primary },
                      ]}
                    >
                      Extracting document contents...
                    </Text>
                  </View>
                ) : (
                  <>
                    <View
                      style={[
                        styles.iconCircle,
                        { backgroundColor: colors.muted },
                      ]}
                    >
                      <Feather
                        name="upload-cloud"
                        size={24}
                        color={colors.primary}
                      />
                    </View>

                    <Text
                      style={[
                        styles.primaryUploadTitle,
                        { color: colors.foreground },
                      ]}
                    >
                      Upload File (PDF / Docx / Image)
                    </Text>

                    <Text
                      style={[
                        styles.primaryUploadSub,
                        { color: colors.mutedForeground },
                      ]}
                    >
                      Document text extraction
                    </Text>
                  </>
                )}
              </Pressable>

              <View style={styles.secondaryInputRow}>
                <Pressable
                  style={[
                    styles.actionTile,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={handleTakePhoto}
                  disabled={isExtracting}
                >
                  <Feather
                    name="camera"
                    size={18}
                    color={colors.primary}
                  />

                  <Text
                    style={[
                      styles.actionTileText,
                      { color: colors.foreground },
                    ]}
                  >
                    Scan Paper
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.actionTile,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={() => {
                    setUploadMode('paste');
                    setDocText('');
                  }}
                >
                  <Feather
                    name="edit-3"
                    size={18}
                    color={colors.primary}
                  />

                  <Text
                    style={[
                      styles.actionTileText,
                      { color: colors.foreground },
                    ]}
                  >
                    Paste Text
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.loadedContainer}>
              <View
                style={[
                  styles.loadedBadgeCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Feather
                  name={
                    uploadMode === 'paste'
                      ? 'edit-3'
                      : 'check-circle'
                  }
                  size={16}
                  color={colors.success}
                />

                <Text
                  style={[
                    styles.loadedBadgeText,
                    { color: colors.success },
                  ]}
                  numberOfLines={1}
                >
                  {uploadMode === 'paste'
                    ? 'Manual Text Input Mode'
                    : uploadedFileName
                      ? `Loaded: ${uploadedFileName}`
                      : 'Document Loaded'}
                </Text>

                <Pressable
                  onPress={resetUpload}
                  style={styles.clearInputBtn}
                >
                  <Feather
                    name="x"
                    size={16}
                    color={colors.foreground}
                  />
                </Pressable>
              </View>

              <TextInput
                style={[
                  styles.textArea,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    color: colors.foreground,
                  },
                ]}
                value={docText}
                onChangeText={setDocText}
                placeholder="Type or paste your legal document text here..."
                placeholderTextColor={colors.mutedForeground}
                multiline
                numberOfLines={6}
                textAlignVertical="top"
              />

              <Text
                style={[
                  styles.charCountText,
                  { color: colors.mutedForeground },
                ]}
              >
                {docText.length} characters
              </Text>
            </View>
          )}
        </View>

        <View style={styles.sectionBlock}>
          <Text
            style={[
              styles.sectionHeaderLabel,
              { color: colors.primary },
            ]}
          >
            2. DOCUMENT CLASSIFICATION
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalChipsContainer}
          >
            {DOC_TYPES.map((dt) => {
              const isSelected = docType === dt;

              return (
                <Pressable
                  key={dt}
                  style={[
                    styles.docTypeChip,
                    {
                      backgroundColor: isSelected
                        ? colors.primary
                        : colors.card,
                      borderColor: isSelected
                        ? colors.primary
                        : colors.border,
                    },
                  ]}
                  onPress={() => setDocType(dt)}
                >
                  <Text
                    style={[
                      styles.docTypeChipText,
                      {
                        color: isSelected
                          ? colors.primaryForeground
                          : colors.foreground,
                        fontWeight: isSelected ? '700' : '500',
                      },
                    ]}
                  >
                    {dt}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.sectionBlock}>
          <Text
            style={[
              styles.sectionHeaderLabel,
              { color: colors.primary },
            ]}
          >
            3. SELECT ANALYSIS MODULE
          </Text>

          <View style={styles.analysisModuleGrid}>
            {ANALYSIS_TYPES.map((at) => {
              const isSelected = analysisType === at.id;

              return (
                <Pressable
                  key={at.id}
                  style={[
                    styles.analysisModuleCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: isSelected
                        ? colors.primary
                        : colors.border,
                    },
                    isSelected && {
                      backgroundColor: colors.muted,
                    },
                  ]}
                  onPress={() => setAnalysisType(at.id)}
                >
                  <View
                    style={[
                      styles.moduleIconBox,
                      { backgroundColor: colors.muted },
                      isSelected && {
                        backgroundColor: colors.card,
                      },
                    ]}
                  >
                    <Feather
                      name={at.icon as any}
                      size={18}
                      color={
                        isSelected
                          ? colors.primary
                          : colors.mutedForeground
                      }
                    />
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.moduleCardTitle,
                        {
                          color: isSelected
                            ? colors.primary
                            : colors.foreground,
                        },
                      ]}
                    >
                      {at.label}
                    </Text>

                    <Text
                      style={[
                        styles.moduleCardDesc,
                        { color: colors.mutedForeground },
                      ]}
                    >
                      {at.desc}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View
          style={{
            paddingHorizontal: 20,
            marginTop: 10,
          }}
        >
          <Pressable
            style={[
              styles.eliteAnalyzeBtn,
              { backgroundColor: colors.primary },
              (!docText.trim() || isAnalyzing) && {
                opacity: 0.5,
              },
            ]}
            onPress={handleAnalyze}
            disabled={!docText.trim() || isAnalyzing}
          >
            {isAnalyzing ? (
              <ActivityIndicator
                color={colors.primaryForeground}
              />
            ) : (
              <>
                <Feather
                  name="zap"
                  size={18}
                  color={colors.primaryForeground}
                />

                <Text
                  style={[
                    styles.eliteAnalyzeBtnText,
                    { color: colors.primaryForeground },
                  ]}
                >
                  Execute AI Analysis ({jurisdiction})
                </Text>
              </>
            )}
          </Pressable>
        </View>
      </KeyboardAwareScrollView>

      <UpgradeModal
        visible={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
        onSubscribe={() => {
          setShowUpgradeModal(false);

          Alert.alert(
            'Subscription Required',
            'Please complete and verify your subscription before using LawVise Pro.'
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    paddingHorizontal: 20,
    marginBottom: 20,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  screenTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 22,
  },
  screenSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
  },
  sectionBlock: {
    marginBottom: 24,
  },
  sectionHeaderLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    letterSpacing: 1.2,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  inputOptionsGrid: {
    paddingHorizontal: 20,
    gap: 10,
  },
  primaryUploadCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    elevation: 3,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryUploadTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
  },
  primaryUploadSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  extractingText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  secondaryInputRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
  },
  actionTileText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  loadedContainer: {
    paddingHorizontal: 20,
    gap: 8,
  },
  loadedBadgeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  loadedBadgeText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
    flex: 1,
  },
  clearInputBtn: {
    padding: 2,
  },
  textArea: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 14,
    minHeight: 130,
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 20,
  },
  charCountText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    textAlign: 'right',
  },
  horizontalChipsContainer: {
    paddingHorizontal: 20,
    gap: 8,
  },
  docTypeChip: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
  },
  docTypeChipText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
  analysisModuleGrid: {
    paddingHorizontal: 20,
    gap: 10,
  },
  analysisModuleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  moduleIconBox: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moduleCardTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    marginBottom: 2,
  },
  moduleCardDesc: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
  },
  eliteAnalyzeBtn: {
    borderRadius: 12,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  eliteAnalyzeBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  backBtn: {
    padding: 4,
  },
  resultTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 16,
  },
  resultSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
  },
  reportContainer: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 18,
  },
  resultText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    lineHeight: 22,
  },
  exportPdfButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(201, 168, 76, 0.15)',
    borderWidth: 1,
    borderColor: '#C9A84C',
    borderRadius: 12,
    height: 48,
  },
  exportPdfText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 14,
    color: '#C9A84C',
  },
  secureBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    justifyContent: 'center',
  },
  secureBadgeText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
});
