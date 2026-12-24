import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Platform,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Share,
} from 'react-native';

import { useColors } from '@/hooks/useColors';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@clerk/expo';
import { useApp } from '@/context/AppContext';
import { fetch } from 'expo/fetch';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Purchases from 'react-native-purchases';

import MatterModal from '@/components/MatterModal';
import { exportToChamberPDF } from '@/services/pdfExport';

const RESEARCH_TYPES = [
  'General',
  'Case Law',
  'Statute',
  'Constitution',
];

const FREE_LIMIT_KEY = '@lawvise_research_free_count';
const MAX_FREE_USES = 25;

const API_DOMAIN =
  process.env.EXPO_PUBLIC_DOMAIN ||
  'law-wise-insight.onrender.com';

export default function ResearchScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { getToken } = useAuth();

  const {
    jurisdiction,
    activeMatter,
    setActiveMatter,
    saveDocument,
  } = useApp();

  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState('General');

  const [isResearching, setIsResearching] = useState(false);
  const [result, setResult] = useState('');
  const [hasResult, setHasResult] = useState(false);

  const [freeUsesLeft, setFreeUsesLeft] = useState(MAX_FREE_USES);
  const [showPaywall, setShowPaywall] = useState(false);
  const [isPro, setIsPro] = useState(false);

  const [showMatterModal, setShowMatterModal] = useState(false);
  const [showPaperModal, setShowPaperModal] = useState(false);
  const [paperTab, setPaperTab] = useState<
    'structured' | 'fulltext'
  >('structured');

  // GLOBAL CASE-LAW STATES

  const [cases, setCases] = useState<any[]>([]);
  const [caseSources, setCaseSources] = useState<any[]>([]);

  const [selectedCase, setSelectedCase] = useState<any>(null);

  const [judgmentText, setJudgmentText] = useState('');
  const [analysisResult, setAnalysisResult] = useState('');

  const [showJudgmentModal, setShowJudgmentModal] =
    useState(false);

  const [isLoadingCases, setIsLoadingCases] = useState(false);
  const [isLoadingJudgment, setIsLoadingJudgment] =
    useState(false);

  const [isAnalyzingCase, setIsAnalyzingCase] = useState(false);

  const [caseNotice, setCaseNotice] = useState('');

  const scrollRef = useRef<ScrollView>(null);

  const padTop =
    insets.top + (Platform.OS === 'web' ? 40 : 16);

  useEffect(() => {
    checkFreeUsage();
    checkProStatus();
  }, []);

  // --------------------------------------------------
  // BASIC ACCOUNT FUNCTIONS
  // --------------------------------------------------

  const checkFreeUsage = async () => {
    try {
      const val = await AsyncStorage.getItem(FREE_LIMIT_KEY);

      const usedCount = val ? parseInt(val, 10) : 0;

      setFreeUsesLeft(
        Math.max(0, MAX_FREE_USES - usedCount)
      );
    } catch {
      setFreeUsesLeft(MAX_FREE_USES);
    }
  };

  const checkProStatus = async () => {
    try {
      const customerInfo = await Purchases.getCustomerInfo();

      if (customerInfo?.entitlements?.active?.['pro']) {
        setIsPro(true);
      }
    } catch {
      setIsPro(false);
    }
  };

  const cleanMarkdown = (text: any) => {
    if (!text) return '';

    const str =
      typeof text === 'string'
        ? text
        : JSON.stringify(text, null, 2);

    return str
      .replace(/#{1,6}\s*/g, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/---/g, '')
      .trim();
  };

  // --------------------------------------------------
  // GLOBAL CASE-LAW HELPERS
  // --------------------------------------------------

  const getCountryCode = () => {
    const value = String(jurisdiction || 'India').toUpperCase();

    if (
      value.includes('UNITED STATES') ||
      value === 'US' ||
      value === 'USA'
    ) {
      return 'USA';
    }

    if (
      value.includes('UNITED KINGDOM') ||
      value === 'UK'
    ) {
      return 'UK';
    }

    if (
      value.includes('UAE') ||
      value.includes('UNITED ARAB')
    ) {
      return 'UAE';
    }

    return 'INDIA';
  };

  const getApiBase = () => {
    return `https://${API_DOMAIN}/api/lawvise/global-cases`;
  };

  const authenticatedFetch = async (
    url: string,
    options: any = {}
  ) => {
    const token = await getToken();

    if (!token) {
      throw new Error(
        'Authentication token unavailable. Please sign in again.'
      );
    }

    return fetch(url, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
  };

  const readApiResponse = async (response: any) => {
    const responseText = await response.text();

    let json: any;

    try {
      json = JSON.parse(responseText);
    } catch {
      throw new Error(
        'The server returned an invalid response: ' +
        responseText.slice(0, 200)
      );
    }

    if (!response.ok || json.success === false) {
      throw new Error(
        json.message ||
        json.error ||
        `Server returned HTTP ${response.status}`
      );
    }

    return json;
  };

  const getCaseTitle = (item: any) => {
    return (
      item?.title ||
      item?.caseName ||
      item?.name ||
      item?.case_name ||
      'Untitled judgment'
    );
  };

  const getCaseCourt = (item: any) => {
    if (typeof item?.court === 'string') {
      return item.court;
    }

    return (
      item?.court?.name ||
      item?.court?.short_name ||
      item?.courtName ||
      'Court not specified'
    );
  };

  const getCaseDate = (item: any) => {
    return (
      item?.decision_date ||
      item?.dateFiled ||
      item?.date ||
      item?.date_decided ||
      'Date not specified'
    );
  };

  const getCaseCitation = (item: any) => {
    if (Array.isArray(item?.citations)) {
      return item.citations
        .map((citation: any) =>
          typeof citation === 'string'
            ? citation
            : citation?.cite || citation?.citation || ''
        )
        .filter(Boolean)
        .join(', ');
    }

    return (
      item?.citation ||
      item?.citations ||
      item?.neutralCitation ||
      'Citation not supplied'
    );
  };

  // --------------------------------------------------
  // CASE-LAW SEARCH
  // --------------------------------------------------

  const handleCaseSearch = async () => {
    if (!query.trim()) {
      Alert.alert(
        'Enter Search',
        'Enter a case name, legal issue or search phrase.'
      );
      return;
    }

    setIsLoadingCases(true);
    setCases([]);
    setCaseSources([]);
    setCaseNotice('');
    setResult('');
    setHasResult(false);

    try {
      const country = getCountryCode();

      const encodedQuery = encodeURIComponent(query.trim());

      let endpoint = '';

      if (country === 'INDIA') {
        endpoint =
          `${getApiBase()}/india/search?q=${encodedQuery}`;
      } else if (country === 'USA') {
        endpoint =
          `${getApiBase()}/usa/search?q=${encodedQuery}`;
      } else if (country === 'UK') {
        endpoint =
          `${getApiBase()}/uk/search?q=${encodedQuery}`;
      } else if (country === 'UAE') {
        endpoint =
          `${getApiBase()}/uae/sources`;
      }

      const response = await authenticatedFetch(endpoint);

      const json = await readApiResponse(response);

      if (country === 'UAE') {
        const sources = json.sources || [];

        setCaseSources(sources);

        setCaseNotice(
          json.notice ||
          'The UAE section currently provides an official source directory. Automated case-law search and judgment retrieval are not enabled.'
        );
      } else {
        const results =
          json.results ||
          json.normalizedSources ||
          [];

        setCases(Array.isArray(results) ? results : []);

        setCaseNotice(
          json.notice ||
          (
            results.length === 0
              ? 'No matching records were returned by the connected source.'
              : 'Search results are provided by the connected legal source. Check each judgment against its original publication.'
          )
        );
      }

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );

    } catch (error: any) {
      console.error('CASE SEARCH ERROR:', error);

      Alert.alert(
        'Case Search Failed',
        error?.message || 'Could not search the connected legal source.'
      );
    } finally {
      setIsLoadingCases(false);
    }
  };

  // --------------------------------------------------
  // OPEN FULL JUDGMENT
  // --------------------------------------------------

  const openJudgment = async (item: any) => {
    const country = getCountryCode();

    setSelectedCase(item);
    setJudgmentText('');
    setAnalysisResult('');
    setShowJudgmentModal(true);
    setIsLoadingJudgment(true);

    try {
      let endpoint = '';

      if (country === 'INDIA') {
        const judgmentId =
          item?.id ||
          item?.docid ||
          item?.docId ||
          item?.doc_id;

        if (!judgmentId) {
          throw new Error(
            'The Indian judgment record does not contain a usable judgment ID.'
          );
        }

        endpoint =
          `${getApiBase()}/india/judgment/${encodeURIComponent(
            String(judgmentId)
          )}/text`;

      } else if (country === 'USA') {
        const clusterId =
          item?.id ||
          item?.clusterId ||
          item?.cluster_id;

        if (!clusterId) {
          throw new Error(
            'The USA judgment record does not contain a cluster ID.'
          );
        }

        endpoint =
          `${getApiBase()}/usa/judgment/${encodeURIComponent(
            String(clusterId)
          )}`;

      } else if (country === 'UK') {
        const uri = item?.uri;

        if (!uri) {
          throw new Error(
            'The UK case record does not contain a judgment URI.'
          );
        }

        endpoint =
          `${getApiBase()}/uk/judgment?uri=${encodeURIComponent(uri)}`;

      } else {
        throw new Error(
          'Automated UAE judgment retrieval is not currently available.'
        );
      }

      const response = await authenticatedFetch(endpoint);

      const json = await readApiResponse(response);

      let extractedText = '';

      if (country === 'INDIA') {
        const raw = json.judgmentText;

        if (typeof raw === 'string') {
          extractedText = raw;
        } else if (Array.isArray(raw?.pages)) {
          extractedText = raw.pages
            .map((page: any) => {
              if (typeof page === 'string') return page;

              return (
                page?.text ||
                page?.content ||
                page?.plain_text ||
                page?.page_text ||
                ''
              );
            })
            .join('\n\n');
        } else if (Array.isArray(json.pages)) {
          extractedText = json.pages
            .map((page: any) =>
              typeof page === 'string'
                ? page
                : page?.text || page?.content || ''
            )
            .join('\n\n');
        } else {
          extractedText = JSON.stringify(
            raw || json.judgment || json,
            null,
            2
          );
        }

      } else if (country === 'USA') {
        const judgment = json.judgment || {};

        const opinions = judgment.opinions || [];

        extractedText = opinions
          .map((opinion: any) =>
            opinion.judgmentText ||
            opinion.text ||
            opinion.html ||
            ''
          )
          .filter(Boolean)
          .join('\n\n');

        if (!extractedText) {
          extractedText = JSON.stringify(
            judgment,
            null,
            2
          );
        }

      } else if (country === 'UK') {
        const xml =
          json.judgment?.xml ||
          json.xml ||
          '';

        if (xml) {
          extractedText = xml
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<\/(p|div|h1|h2|h3|h4|br|section)>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&#(\d+);/g, (_: any, code: string) =>
              String.fromCharCode(Number(code))
            )
            .replace(/[ \t]+/g, ' ')
            .replace(/\n\s+/g, '\n')
            .trim();
        }
      }

      if (!extractedText.trim()) {
        extractedText =
          'The source returned a judgment record, but readable judgment text was not available.';
      }

      setJudgmentText(extractedText);

    } catch (error: any) {
      console.error('JUDGMENT RETRIEVAL ERROR:', error);

      setJudgmentText('');

      Alert.alert(
        'Judgment Retrieval Failed',
        error?.message || 'Could not retrieve the judgment.'
      );
    } finally {
      setIsLoadingJudgment(false);
    }
  };

  // --------------------------------------------------
  // AI CASE ANALYSIS
  // --------------------------------------------------

  const handleAnalyzeJudgment = async () => {
    const country = getCountryCode();

    if (country === 'UK') {
      Alert.alert(
        'Analysis Unavailable',
        'AI analysis of UK judgments is disabled pending the required licensing permission.'
      );
      return;
    }

    if (country === 'UAE') {
      Alert.alert(
        'Analysis Unavailable',
        'Automated UAE judgment retrieval and AI analysis are not currently enabled.'
      );
      return;
    }

    if (judgmentText.trim().length < 100) {
      Alert.alert(
        'Insufficient Judgment Text',
        'The retrieved judgment text is too short to analyse reliably.'
      );
      return;
    }

    setIsAnalyzingCase(true);
    setAnalysisResult('');

    try {
      const payload = {
        judgmentText: judgmentText.slice(0, 25000),
        jurisdiction: country === 'USA' ? 'USA' : 'India',
        caseTitle: getCaseTitle(selectedCase),
        citation: getCaseCitation(selectedCase),
        court: getCaseCourt(selectedCase),
        decisionDate: getCaseDate(selectedCase),
        sourceUrl:
          selectedCase?.sourceUrl ||
          selectedCase?.source_url ||
          selectedCase?.judgmentUrl ||
          selectedCase?.uri ||
          '',
        analysisType: 'full_analysis',
        language: 'English',
      };

      const response = await authenticatedFetch(
        `https://${API_DOMAIN}/api/lawvise/case-analysis`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );

      const json = await readApiResponse(response);

      const analysis =
        json.analysis ||
        json.result ||
        json.content ||
        '';

      if (!analysis) {
        throw new Error(
          'The analysis service did not return an analysis.'
        );
      }

      setAnalysisResult(
        typeof analysis === 'string'
          ? analysis
          : JSON.stringify(analysis, null, 2)
      );

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );

      if (judgmentText.length > 25000) {
        Alert.alert(
          'Text Limit',
          'Only the first 25,000 characters were sent for analysis.'
        );
      }

    } catch (error: any) {
      console.error('CASE ANALYSIS ERROR:', error);

      Alert.alert(
        'Analysis Failed',
        error?.message || 'Could not analyse this judgment.'
      );
    } finally {
      setIsAnalyzingCase(false);
    }
  };

  const copyJudgmentAnalysis = async () => {
    if (!analysisResult) return;

    await Clipboard.setStringAsync(
      cleanMarkdown(analysisResult)
    );

    Alert.alert(
      'Copied',
      'Case analysis copied to clipboard.'
    );
  };

  // --------------------------------------------------
  // GENERAL LEGAL RESEARCH
  // --------------------------------------------------

  const handleResearch = async () => {
    if (!query.trim()) {
      Alert.alert(
        'Enter Query',
        'Please enter a research query, case name, or statute.'
      );
      return;
    }

    Haptics.impactAsync(
      Haptics.ImpactFeedbackStyle.Medium
    );

    // Case-law search is separate from AI research credits.
    if (selectedType === 'Case Law') {
      await handleCaseSearch();
      return;
    }

    if (freeUsesLeft <= 0 && !isPro) {
      setShowPaywall(true);
      return;
    }

    setIsResearching(true);
    setResult('');
    setHasResult(true);

    const trimmedQuery = query.trim();

    try {
      const token = await getToken();

      if (!token) {
        throw new Error(
          'Authentication token unavailable. Please sign in again.'
        );
      }

      const domain =
        process.env.EXPO_PUBLIC_DOMAIN ||
        'law-wise-insight.onrender.com';

      const researchType =
        selectedType.toLowerCase().replace(' ', '_');

      const response = await fetch(
        `https://${domain}/api/lawvise/research`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            query: trimmedQuery,
            jurisdiction,
            researchType,
            matterId: activeMatter
              ? activeMatter.id
              : null,
          }),
        }
      );

      const responseText = await response.text();

      console.log(
        'RESEARCH HTTP STATUS:',
        response.status
      );

      console.log(
        'RESEARCH RESPONSE:',
        responseText
      );

      if (!response.ok) {
        throw new Error(
          `Server returned HTTP ${response.status}: ${responseText}`
        );
      }

      let json: any;

      try {
        json = JSON.parse(responseText);
      } catch {
        throw new Error(
          'Server returned invalid JSON: ' +
          responseText.slice(0, 300)
        );
      }

      if (json.success === false) {
        throw new Error(
          json.message ||
          json.error ||
          'Research request failed.'
        );
      }

      const researchResult =
        json.result ??
        json.content ??
        json.text ??
        json.memorandum;

      if (
        researchResult === undefined ||
        researchResult === null ||
        researchResult === ''
      ) {
        throw new Error(
          'No research result found in server response.'
        );
      }

      const finalResult =
        typeof researchResult === 'string'
          ? researchResult
          : JSON.stringify(researchResult, null, 2);

      setResult(finalResult);
      setHasResult(true);

      // Count successful AI research requests only.
      if (!isPro) {
        const val = await AsyncStorage.getItem(
          FREE_LIMIT_KEY
        );

        const usedCount = val
          ? parseInt(val, 10)
          : 0;

        const newCount = usedCount + 1;

        await AsyncStorage.setItem(
          FREE_LIMIT_KEY,
          newCount.toString()
        );

        setFreeUsesLeft(
          Math.max(0, MAX_FREE_USES - newCount)
        );
      }

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );

    } catch (err: any) {
      console.error('LEGAL RESEARCH ERROR:', err);

      const errorMessage =
        err instanceof Error
          ? err.message
          : String(err);

      Alert.alert(
        'Research Error',
        'Could not retrieve legal research data.\n\n' +
        errorMessage.slice(0, 300)
      );

      setResult('');
      setHasResult(false);

    } finally {
      setIsResearching(false);
    }
  };

  // --------------------------------------------------
  // UPGRADE
  // --------------------------------------------------

  const handleUpgrade = async () => {
    Haptics.impactAsync(
      Haptics.ImpactFeedbackStyle.Light
    );

    try {
      const offerings = await Purchases.getOfferings();

      if (offerings.current?.monthly) {
        const { customerInfo } =
          await Purchases.purchasePackage(
            offerings.current.monthly
          );

        if (customerInfo.entitlements.active['pro']) {
          setIsPro(true);
          setShowPaywall(false);

          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          );

          Alert.alert(
            'Success',
            'Welcome to LawVise Pro!'
          );
        } else {
          Alert.alert(
            'Subscription Pending',
            'The Pro entitlement was not found in your purchase.'
          );
        }
      } else {
        Alert.alert(
          'Notice',
          'Billing packages are currently being configured.'
        );
      }
    } catch (error: any) {
      if (error?.userCancelled) {
        return;
      }

      Alert.alert(
        'Purchase Failed',
        error?.message ||
        'The purchase could not be completed. Please try again.'
      );
    }
  };

  // --------------------------------------------------
  // COPY AND SHARE
  // --------------------------------------------------

  const handleCopy = async () => {
    if (!result) return;

    await Clipboard.setStringAsync(
      cleanMarkdown(result)
    );

    Haptics.notificationAsync(
      Haptics.NotificationFeedbackType.Success
    );

    Alert.alert(
      'Copied',
      'Clean research memorandum copied to clipboard.'
    );
  };

  const handleShare = async () => {
    if (!result) return;

    try {
      await Share.share({
        message: cleanMarkdown(result),
        title: 'LawVise Research Memorandum',
      });

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );
    } catch {
      Alert.alert(
        'Share Failed',
        'Could not share the research memorandum.'
      );
    }
  };

  // --------------------------------------------------
  // EXPORT PDF
  // --------------------------------------------------

  const handleExportPDF = async () => {
    if (!result) return;

    Haptics.impactAsync(
      Haptics.ImpactFeedbackStyle.Medium
    );

    const cleanResultText = cleanMarkdown(result);

    const sanitizedTitle = query
      ? query
          .replace(/[^a-zA-Z0-9]/g, '_')
          .substring(0, 30)
      : 'Legal_Research';

    await exportToChamberPDF({
      title:
        `Legal Research Paper: ${sanitizedTitle.replace(/_/g, ' ')}`,
      subtitle:
        `Jurisdiction: ${jurisdiction.toUpperCase()} | Scope: ${selectedType}`,
      sections: [
        {
          heading: 'Research Memorandum Analysis',
          content: cleanResultText,
        },
      ],
      footerNote:
        'LawVise Research Memorandum • Verify authorities against original sources.',
    });
  };

  // --------------------------------------------------
  // EXPORT MARKDOWN
  // --------------------------------------------------

  const handleExportMarkdown = async () => {
    if (!result) return;

    Haptics.impactAsync(
      Haptics.ImpactFeedbackStyle.Medium
    );

    try {
      const markdownContent =
        `# LawVise Legal Research Paper\n\n` +
        `> Jurisdiction: ${jurisdiction.toUpperCase()} | Scope: ${selectedType}\n\n` +
        `---\n\n${result}`;

      const sanitizedTitle = query
        ? query
            .replace(/[^a-zA-Z0-9]/g, '_')
            .substring(0, 25)
        : 'Research';

      const filename =
        FileSystem.cacheDirectory +
        `LawVise_${sanitizedTitle}.md`;

      await FileSystem.writeAsStringAsync(
        filename,
        markdownContent,
        {
          encoding: FileSystem.EncodingType.UTF8,
        }
      );

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(filename, {
          mimeType: 'text/markdown',
          dialogTitle: 'Export Markdown Research Paper',
        });
      }
    } catch {
      Alert.alert(
        'Export Failed',
        'Could not generate Markdown file.'
      );
    }
  };

  // --------------------------------------------------
  // SAVE TO VAULT
  // --------------------------------------------------

  const handleSaveToVault = async () => {
    if (!result) return;

    try {
      await saveDocument({
        title: `Research: ${query.slice(0, 30)}...`,
        documentType: 'research',
        content: cleanMarkdown(result),
        analysisType: selectedType.toLowerCase(),
        matterId: activeMatter
          ? activeMatter.id
          : null,
      });

      Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success
      );

      Alert.alert(
        'Saved',
        'Research memorandum saved to your firm vault & matter log.'
      );
    } catch {
      Alert.alert(
        'Save Failed',
        'Could not save memorandum to vault.'
      );
    }
  };

  // --------------------------------------------------
  // PAPER SECTIONS
  // --------------------------------------------------

  const parsePaperSections = (rawText: string) => {
    const cleaned = cleanMarkdown(rawText);

    const parts = cleaned.split(
      /\n(?=[0-9]+\.\s|[A-Z\s]{4,}:)/
    );

    return parts.map((part, index) => {
      const lines = part.trim().split('\n');

      const title = lines[0];
      const content = lines.slice(1).join('\n');

      if (!content) {
        return {
          id: index,
          title: 'MEMORANDUM OVERVIEW',
          content: title,
        };
      }

      return {
        id: index,
        title,
        content,
      };
    });
  };

  // --------------------------------------------------
  // PAYWALL SCREEN
  // --------------------------------------------------

  if (showPaywall) {
    return (
      <View
        style={[
          styles.container,
          styles.centerContainer,
          {
            paddingTop: insets.top + 20,
            paddingBottom: insets.bottom + 20,
            backgroundColor: colors.background,
          },
        ]}
      >
        <Feather
          name="shield"
          size={48}
          color="#C9A84C"
          style={{ marginBottom: 16 }}
        />

        <Text style={styles.paywallTitle}>
          Unlock Unlimited Research
        </Text>

        <Text style={styles.paywallSubtitle}>
          You have used your {MAX_FREE_USES} free research credits.
          Upgrade to Pro for unlimited AI legal research.
        </Text>

        <Pressable
          style={styles.upgradeBtn}
          onPress={handleUpgrade}
        >
          <Text style={styles.upgradeBtnText}>
            Upgrade to Pro (₹299/mo)
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setShowPaywall(false)}
          style={{ marginTop: 16, padding: 8 }}
        >
          <Text
            style={{ color: colors.mutedForeground }}
          >
            Back to research
          </Text>
        </Pressable>
      </View>
    );
  }

  // --------------------------------------------------
  // MAIN SCREEN
  // --------------------------------------------------

  return (
    <KeyboardAvoidingView
      behavior={
        Platform.OS === 'ios'
          ? 'padding'
          : undefined
      }
      style={[
        styles.container,
        { backgroundColor: colors.background },
      ]}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{
          paddingTop: padTop,
          paddingBottom: insets.bottom + 100,
          paddingHorizontal: 20,
        }}
        onContentSizeChange={() =>
          hasResult &&
          scrollRef.current?.scrollToEnd({
            animated: true,
          })
        }
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* HEADER */}

        <View style={styles.headerContainer}>
          <View style={styles.titleRow}>
            <Feather
              name="book-open"
              size={22}
              color="#C9A84C"
            />

            <Text
              style={[
                styles.screenTitle,
                { color: colors.foreground },
              ]}
            >
              Legal Research Hub
            </Text>
          </View>

          <Text
            style={[
              styles.screenSub,
              { color: colors.mutedForeground },
            ]}
          >
            Research case laws, statutes and legal issues.
            {' '}({freeUsesLeft} free AI research uses remaining)
          </Text>
        </View>

        {/* COMPLIANCE BADGE */}

        <View style={styles.complianceBadge}>
          <Feather
            name="shield"
            size={16}
            color="#60A5FA"
          />

          <View style={{ flex: 1 }}>
            <Text style={styles.complianceTitle}>
              Multi-Jurisdictional Legal Research
            </Text>

            <Text style={styles.complianceSub}>
              Source availability and verification status should be checked for each result.
            </Text>
          </View>
        </View>

        {/* MATTER WORKSPACE */}

        <Pressable
          onPress={() => {
            Haptics.impactAsync(
              Haptics.ImpactFeedbackStyle.Light
            );
            setShowMatterModal(true);
          }}
          style={[
            styles.matterBanner,
            {
              backgroundColor: colors.card,
              borderColor: '#C9A84C',
            },
          ]}
        >
          <View style={styles.matterIconBox}>
            <Feather
              name="briefcase"
              size={16}
              color="#C9A84C"
            />
          </View>

          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.matterLabel,
                { color: colors.mutedForeground },
              ]}
            >
              FIRM MATTER WORKSPACE
            </Text>

            <Text
              style={[
                styles.matterName,
                { color: colors.foreground },
              ]}
              numberOfLines={1}
            >
              {activeMatter
                ? activeMatter.title
                : 'General Practice (Tap to assign matter)'}
            </Text>
          </View>

          <Feather
            name="chevron-down"
            size={16}
            color={colors.mutedForeground}
          />
        </Pressable>

        {/* QUERY */}

        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeaderLabel}>
            1. RESEARCH QUERY
          </Text>

          <View
            style={[
              styles.queryWrapper,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <Feather
              name="search"
              size={18}
              color={colors.mutedForeground}
              style={styles.queryIcon}
            />

            <TextInput
              style={[
                styles.queryInput,
                { color: colors.foreground },
              ]}
              value={query}
              onChangeText={setQuery}
              placeholder="Search a case name, statute, or legal issue..."
              placeholderTextColor={colors.mutedForeground}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
          </View>
        </View>

        {/* RESEARCH TYPE */}

        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeaderLabel}>
            2. RESEARCH SCOPE
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={
              styles.horizontalChipsContainer
            }
          >
            {RESEARCH_TYPES.map((type) => {
              const isSelected =
                selectedType === type;

              return (
                <Pressable
                  key={type}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: isSelected
                        ? '#C9A84C'
                        : colors.card,
                      borderColor: isSelected
                        ? '#C9A84C'
                        : colors.border,
                    },
                  ]}
                  onPress={() => {
                    setSelectedType(type);
                    setCases([]);
                    setCaseSources([]);
                    setCaseNotice('');
                    setResult('');
                    setHasResult(false);
                  }}
                >
                  <Text
                    style={[
                      styles.chipText,
                      {
                        color: isSelected
                          ? '#070D24'
                          : colors.foreground,
                      },
                    ]}
                  >
                    {type}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* JURISDICTION */}

        <View style={styles.jurisdictionRow}>
          <Feather
            name="globe"
            size={13}
            color={colors.mutedForeground}
          />

          <Text
            style={[
              styles.jurisdictionText,
              { color: colors.mutedForeground },
            ]}
          >
            Jurisdiction: {jurisdiction}
          </Text>
        </View>

        {/* SEARCH BUTTON */}

        <Pressable
          style={[
            styles.researchBtn,
            (
              !query.trim() ||
              isResearching ||
              isLoadingCases
            ) && { opacity: 0.5 },
          ]}
          onPress={handleResearch}
          disabled={
            !query.trim() ||
            isResearching ||
            isLoadingCases
          }
        >
          {isResearching || isLoadingCases ? (
            <ActivityIndicator color="#070D24" />
          ) : (
            <>
              <Feather
                name="zap"
                size={18}
                color="#070D24"
              />

              <Text style={styles.researchBtnText}>
                {selectedType === 'Case Law'
                  ? 'Search Case Law'
                  : freeUsesLeft > 0 || isPro
                    ? `Run Legal Research (${freeUsesLeft} free left)`
                    : 'Run Legal Research (Upgrade Required)'}
              </Text>
            </>
          )}
        </Pressable>

        {/* UAE SOURCE DIRECTORY */}

        {selectedType === 'Case Law' &&
          getCountryCode() === 'UAE' &&
          caseSources.length > 0 && (
            <View style={styles.caseSection}>
              <Text style={styles.caseSectionTitle}>
                UAE OFFICIAL SOURCE DIRECTORY
              </Text>

              {caseSources.map(
                (source: any, index: number) => (
                  <View
                    key={String(source.id || index)}
                    style={[
                      styles.caseCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.caseTitle,
                        { color: colors.foreground },
                      ]}
                    >
                      {source.name ||
                        source.title ||
                        'Legal source'}
                    </Text>

                    <Text style={styles.caseMeta}>
                      {source.description ||
                        source.jurisdiction ||
                        'Official legal source directory'}
                    </Text>

                    {source.url && (
                      <Pressable
                        style={styles.caseOpenButton}
                        onPress={() => {
                          Share.share({
                            message: source.url,
                          });
                        }}
                      >
                        <Feather
                          name="external-link"
                          size={14}
                          color="#070D24"
                        />

                        <Text style={styles.caseOpenButtonText}>
                          Share Source Link
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )
              )}
            </View>
          )}

        {/* CASE SEARCH NOTICE */}

        {selectedType === 'Case Law' &&
          !!caseNotice && (
            <View style={styles.noticeBox}>
              <Feather
                name="info"
                size={15}
                color="#93C5FD"
              />

              <Text style={styles.noticeText}>
                {caseNotice}
              </Text>
            </View>
          )}

        {/* CASE RESULTS */}

        {selectedType === 'Case Law' &&
          cases.length > 0 && (
            <View style={styles.caseSection}>
              <Text style={styles.caseSectionTitle}>
                CASE LAW SEARCH RESULTS ({cases.length})
              </Text>

              {cases.map((item: any, index: number) => (
                <Pressable
                  key={String(
                    item.id ||
                    item.docid ||
                    item.uri ||
                    index
                  )}
                  onPress={() => openJudgment(item)}
                  style={[
                    styles.caseCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.caseCardTop}>
                    <Feather
                      name="file-text"
                      size={17}
                      color="#C9A84C"
                    />

                    <Text style={styles.caseSourceLabel}>
                      {getCountryCode()} SOURCE
                    </Text>
                  </View>

                  <Text
                    style={[
                      styles.caseTitle,
                      { color: colors.foreground },
                    ]}
                  >
                    {getCaseTitle(item)}
                  </Text>

                  <Text style={styles.caseMeta}>
                    Court: {getCaseCourt(item)}
                  </Text>

                  <Text style={styles.caseMeta}>
                    Date: {getCaseDate(item)}
                  </Text>

                  <Text style={styles.caseMeta}>
                    Citation: {getCaseCitation(item)}
                  </Text>

                  <View style={styles.caseOpenButton}>
                    <Feather
                      name="book-open"
                      size={14}
                      color="#070D24"
                    />

                    <Text style={styles.caseOpenButtonText}>
                      Open Judgment
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}

        {/* GENERAL RESEARCH RESULT */}

        {hasResult && (
          <View
            style={[
              styles.resultContainer,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.resultHeader}>
              <Feather
                name="file-text"
                size={16}
                color="#C9A84C"
              />

              <Text
                style={[
                  styles.resultHeaderText,
                  { color: colors.foreground },
                ]}
              >
                Research Memorandum
              </Text>

              {isResearching && (
                <ActivityIndicator
                  color="#C9A84C"
                  size="small"
                />
              )}
            </View>

            <Text
              style={[
                styles.resultText,
                { color: colors.foreground },
              ]}
            >
              {cleanMarkdown(result)}
            </Text>

            {!isResearching && result ? (
              <View style={styles.actionBarContainer}>
                <Pressable
                  style={[
                    styles.actionBtn,
                    {
                      backgroundColor:
                        'rgba(201, 168, 76, 0.15)',
                      borderColor: '#C9A84C',
                      marginBottom: 6,
                    },
                  ]}
                  onPress={() => {
                    Haptics.impactAsync(
                      Haptics.ImpactFeedbackStyle.Light
                    );
                    setShowPaperModal(true);
                  }}
                >
                  <Feather
                    name="file"
                    size={14}
                    color="#C9A84C"
                  />

                  <Text
                    style={[
                      styles.actionBtnText,
                      { fontFamily: 'Inter_700Bold' },
                    ]}
                  >
                    View Formatted Research Paper & Text
                  </Text>
                </Pressable>

                <View style={styles.actionRow}>
                  <Pressable
                    style={styles.actionBtn}
                    onPress={handleCopy}
                  >
                    <Feather
                      name="copy"
                      size={14}
                      color="#C9A84C"
                    />

                    <Text style={styles.actionBtnText}>
                      Copy
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.actionBtn}
                    onPress={handleShare}
                  >
                    <Feather
                      name="share-2"
                      size={14}
                      color="#C9A84C"
                    />

                    <Text style={styles.actionBtnText}>
                      Share
                    </Text>
                  </Pressable>
                </View>

                <Pressable
                  style={[
                    styles.actionBtn,
                    styles.primaryActionBtn,
                  ]}
                  onPress={handleSaveToVault}
                >
                  <Feather
                    name="save"
                    size={15}
                    color="#070D24"
                  />

                  <Text
                    style={[
                      styles.actionBtnText,
                      {
                        color: '#070D24',
                        fontFamily: 'Inter_700Bold',
                      },
                    ]}
                  >
                    Save to Vault
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

      {/* ------------------------------------------------
          JUDGMENT VIEWER MODAL
      ------------------------------------------------ */}

      <Modal
        visible={showJudgmentModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() =>
          setShowJudgmentModal(false)
        }
      >
        <View
          style={[
            styles.paperModalContainer,
            { backgroundColor: colors.background },
          ]}
        >
          <View
            style={[
              styles.paperModalHeader,
              { borderBottomColor: colors.border },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.paperModalTitle,
                  { color: colors.foreground },
                ]}
              >
                Judgment Viewer
              </Text>

              <Text
                style={[
                  styles.caseMeta,
                  { marginTop: 4 },
                ]}
              >
                {getCountryCode()} · Original source retrieval
              </Text>
            </View>

            <Pressable
              onPress={() =>
                setShowJudgmentModal(false)
              }
              style={styles.closeBtn}
            >
              <Feather
                name="x"
                size={22}
                color={colors.foreground}
              />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={{
              padding: 20,
              paddingBottom: 60,
            }}
          >
            <Text
              style={[
                styles.caseTitle,
                {
                  color: colors.foreground,
                  marginBottom: 12,
                },
              ]}
            >
              {selectedCase
                ? getCaseTitle(selectedCase)
                : 'Judgment'}
            </Text>

            <View style={styles.noticeBox}>
              <Feather
                name="info"
                size={15}
                color="#93C5FD"
              />

              <Text style={styles.noticeText}>
                Retrieved content should be checked against the original court publication before being relied upon.
              </Text>
            </View>

            {isLoadingJudgment ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator
                  size="large"
                  color="#C9A84C"
                />

                <Text style={styles.loadingText}>
                  Retrieving judgment...
                </Text>
              </View>
            ) : (
              <Text
                selectable
                style={[
                  styles.judgmentText,
                  { color: colors.foreground },
                ]}
              >
                {judgmentText ||
                  'Judgment text is not available.'}
              </Text>
            )}

            {/* AI ANALYSIS BUTTON */}

            {!isLoadingJudgment &&
              judgmentText.length >= 100 &&
              (
                getCountryCode() === 'INDIA' ||
                getCountryCode() === 'USA'
              ) && (
                <Pressable
                  style={[
                    styles.researchBtn,
                    { marginTop: 24 },
                    isAnalyzingCase && {
                      opacity: 0.6,
                    },
                  ]}
                  onPress={handleAnalyzeJudgment}
                  disabled={isAnalyzingCase}
                >
                  {isAnalyzingCase ? (
                    <ActivityIndicator color="#070D24" />
                  ) : (
                    <>
                      <Feather
                        name="cpu"
                        size={17}
                        color="#070D24"
                      />

                      <Text style={styles.researchBtnText}>
                        AI Analyse This Judgment
                      </Text>
                    </>
                  )}
                </Pressable>
              )}

            {/* AI ANALYSIS RESULT */}

            {!!analysisResult && (
              <View
                style={[
                  styles.analysisCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.resultHeader}>
                  <Feather
                    name="cpu"
                    size={17}
                    color="#C9A84C"
                  />

                  <Text
                    style={[
                      styles.resultHeaderText,
                      { color: colors.foreground },
                    ]}
                  >
                    AI CASE ANALYSIS
                  </Text>
                </View>

                <Text
                  style={[
                    styles.resultText,
                    { color: colors.foreground },
                  ]}
                >
                  {cleanMarkdown(analysisResult)}
                </Text>

                <Pressable
                  style={styles.actionBtn}
                  onPress={copyJudgmentAnalysis}
                >
                  <Feather
                    name="copy"
                    size={14}
                    color="#C9A84C"
                  />

                  <Text style={styles.actionBtnText}>
                    Copy Analysis
                  </Text>
                </Pressable>
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ------------------------------------------------
          RESEARCH PAPER MODAL
      ------------------------------------------------ */}

      <Modal
        visible={showPaperModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() =>
          setShowPaperModal(false)
        }
      >
        <View
          style={[
            styles.paperModalContainer,
            { backgroundColor: colors.background },
          ]}
        >
          <View
            style={[
              styles.paperModalHeader,
              { borderBottomColor: colors.border },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Feather
                name="award"
                size={20}
                color="#C9A84C"
              />

              <Text
                style={[
                  styles.paperModalTitle,
                  { color: colors.foreground },
                ]}
              >
                Legal Research Paper
              </Text>
            </View>

            <Pressable
              onPress={() => setShowPaperModal(false)}
              style={styles.closeBtn}
            >
              <Feather
                name="x"
                size={20}
                color={colors.foreground}
              />
            </Pressable>
          </View>

          <View
            style={[
              styles.tabRow,
              { borderBottomColor: colors.border },
            ]}
          >
            <Pressable
              style={[
                styles.tabBtn,
                paperTab === 'structured' && {
                  borderBottomColor: '#C9A84C',
                  borderBottomWidth: 2,
                },
              ]}
              onPress={() =>
                setPaperTab('structured')
              }
            >
              <Text
                style={[
                  styles.tabText,
                  {
                    color:
                      paperTab === 'structured'
                        ? '#C9A84C'
                        : colors.mutedForeground,
                  },
                ]}
              >
                Structured Sections
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.tabBtn,
                paperTab === 'fulltext' && {
                  borderBottomColor: '#C9A84C',
                  borderBottomWidth: 2,
                },
              ]}
              onPress={() =>
                setPaperTab('fulltext')
              }
            >
              <Text
                style={[
                  styles.tabText,
                  {
                    color:
                      paperTab === 'fulltext'
                        ? '#C9A84C'
                        : colors.mutedForeground,
                  },
                ]}
              >
                Full Continuous Text
              </Text>
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={{
              padding: 24,
              paddingBottom: 80,
            }}
          >
            <View
              style={[
                styles.paperHeaderBadge,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={styles.paperBadgeText}>
                LAWVISE RESEARCH PAPER
              </Text>

              <Text
                style={[
                  styles.paperSubText,
                  { color: colors.mutedForeground },
                ]}
              >
                Jurisdiction: {jurisdiction.toUpperCase()} |
                {' '}Scope: {selectedType}
              </Text>
            </View>

            {paperTab === 'structured' ? (
              parsePaperSections(result).map((sec) => (
                <View
                  key={sec.id}
                  style={[
                    styles.paperSectionCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={styles.paperSectionTitle}>
                    {sec.title}
                  </Text>

                  <Text
                    style={[
                      styles.paperSectionContent,
                      { color: colors.foreground },
                    ]}
                  >
                    {sec.content}
                  </Text>
                </View>
              ))
            ) : (
              <View
                style={[
                  styles.paperSectionCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={styles.paperSectionTitle}>
                  COMPLETE MEMORANDUM TEXT
                </Text>

                <Text
                  style={[
                    styles.paperSectionContent,
                    {
                      color: colors.foreground,
                      lineHeight: 26,
                    },
                  ]}
                >
                  {cleanMarkdown(result)}
                </Text>
              </View>
            )}
          </ScrollView>

          <View
            style={[
              styles.paperModalFooter,
              {
                borderTopColor: colors.border,
                backgroundColor: colors.card,
                paddingBottom: Math.max(
                  insets.bottom,
                  16
                ),
                flexDirection: 'row',
                gap: 10,
              },
            ]}
          >
            <Pressable
              style={[
                styles.actionBtn,
                { flex: 1, borderColor: '#C9A84C' },
              ]}
              onPress={handleExportPDF}
            >
              <Feather
                name="file-text"
                size={15}
                color="#C9A84C"
              />

              <Text style={styles.actionBtnText}>
                Export PDF
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.actionBtn,
                { flex: 1, borderColor: '#C9A84C' },
              ]}
              onPress={handleExportMarkdown}
            >
              <Feather
                name="code"
                size={15}
                color="#C9A84C"
              />

              <Text style={styles.actionBtnText}>
                Export MD
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.researchBtn,
                {
                  flex: 1.2,
                  marginBottom: 0,
                  height: 46,
                },
              ]}
              onPress={() => {
                setShowPaperModal(false);
                handleSaveToVault();
              }}
            >
              <Feather
                name="save"
                size={15}
                color="#070D24"
              />

              <Text style={styles.researchBtnText}>
                Save to Vault
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* MATTER MODAL */}

      <MatterModal
        visible={showMatterModal}
        onClose={() => setShowMatterModal(false)}
        activeMatter={activeMatter}
        onSelectMatter={(matter) =>
          setActiveMatter(matter)
        }
      />
    </KeyboardAvoidingView>
  );
}

// ==================================================
// STYLES
// ==================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },

  centerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },

  headerContainer: {
    marginBottom: 12,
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

  complianceBadge: {
    backgroundColor: '#1E3A8A',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  complianceTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#BFDBFE',
  },

  complianceSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: '#93C5FD',
    marginTop: 2,
  },

  matterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    marginBottom: 20,
  },

  matterIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(201, 168, 76, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },

  matterLabel: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
  },

  matterName: {
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
    marginTop: 1,
  },

  sectionBlock: {
    marginBottom: 20,
  },

  sectionHeaderLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: '#C9A84C',
    letterSpacing: 1.2,
    marginBottom: 10,
  },

  queryWrapper: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    alignItems: 'flex-start',
  },

  queryIcon: {
    marginRight: 10,
    marginTop: 2,
  },

  queryInput: {
    flex: 1,
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 22,
    minHeight: 70,
  },

  horizontalChipsContainer: {
    gap: 8,
  },

  chip: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    borderWidth: 1,
  },

  chipText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },

  jurisdictionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 20,
  },

  jurisdictionText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
  },

  researchBtn: {
    backgroundColor: '#C9A84C',
    borderRadius: 12,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 24,
    paddingHorizontal: 10,
  },

  researchBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#070D24',
  },

  resultContainer: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
  },

  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },

  resultHeaderText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    flex: 1,
  },

  resultText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 24,
    marginBottom: 16,
  },

  actionBarContainer: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    paddingTop: 14,
    gap: 10,
  },

  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },

  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C9A84C',
  },

  primaryActionBtn: {
    backgroundColor: '#C9A84C',
    width: '100%',
    borderWidth: 0,
  },

  actionBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#C9A84C',
  },

  caseSection: {
    marginBottom: 20,
  },

  caseSectionTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#C9A84C',
    letterSpacing: 1,
    marginBottom: 12,
  },

  caseCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },

  caseCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },

  caseSourceLabel: {
    color: '#C9A84C',
    fontFamily: 'Inter_700Bold',
    fontSize: 10,
    letterSpacing: 1,
  },

  caseTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 8,
  },

  caseMeta: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 19,
    marginBottom: 3,
  },

  caseOpenButton: {
    backgroundColor: '#C9A84C',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },

  caseOpenButtonText: {
    color: '#070D24',
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
  },

  noticeBox: {
    backgroundColor: '#172554',
    borderColor: '#3B82F6',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    marginBottom: 14,
  },

  noticeText: {
    color: '#BFDBFE',
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    lineHeight: 19,
    flex: 1,
  },

  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },

  loadingText: {
    color: '#94A3B8',
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    marginTop: 12,
  },

  judgmentText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 24,
  },

  analysisCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginTop: 20,
  },

  paperModalContainer: {
    flex: 1,
  },

  paperModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
  },

  paperModalTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 18,
  },

  closeBtn: {
    padding: 4,
  },

  tabRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },

  tabBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },

  tabText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },

  paperHeaderBadge: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    marginBottom: 20,
    alignItems: 'center',
  },

  paperBadgeText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 11,
    color: '#C9A84C',
    letterSpacing: 1,
  },

  paperSubText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    marginTop: 4,
  },

  paperSectionCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },

  paperSectionTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    color: '#C9A84C',
    letterSpacing: 0.8,
    marginBottom: 8,
  },

  paperSectionContent: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 24,
  },

  paperModalFooter: {
    padding: 16,
    borderTopWidth: 1,
  },

  paywallTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 26,
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 10,
  },

  paywallSubtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },

  upgradeBtn: {
    width: '100%',
    height: 52,
    backgroundColor: '#C9A84C',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  upgradeBtnText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
    color: '#070D24',
  },
});
