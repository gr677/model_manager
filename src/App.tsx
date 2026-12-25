/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { scriptEvaluationService } from './services/scriptEvaluationService';
import {
  DiagramDocument,
  DiagramPage,
  DiagramNode,
  DiagramEdge,
  Collaborator,
  UserRole,
  SyncQueueItem,
  DiagramType,
  AppTheme,
  StudioSettings,
  ChildDiagramRef,
  getNodeChildDiagrams,
  WorkspaceSnapshot,
} from './types/diagram';
import { initialDiagramDocument } from './data/seedDiagrams';
import { SHAPE_TEMPLATES } from './data/shapeDefinitions';
import { offlineSyncService } from './services/offlineSync';
import { collaborationService } from './services/collaboration';
import { AppHeader } from './components/header/AppHeader';
import { ShapePaletteSidebar } from './components/sidebar/ShapePaletteSidebar';
import { DiagramCanvas } from './components/canvas/DiagramCanvas';
import { MondayGanttBoard } from './components/canvas/MondayGanttBoard';
import { NodeInspector } from './components/inspector/NodeInspector';
import { VersionHistoryModal } from './components/modals/VersionHistoryModal';
import { SnapshotComparisonModal } from './components/modals/SnapshotComparisonModal';
import { RestApiModal } from './components/modals/RestApiModal';
import { OfflineSyncModal } from './components/modals/OfflineSyncModal';
import { NewPageModal } from './components/modals/NewPageModal';
import { DiagramTypesGalleryModal } from './components/modals/DiagramTypesGalleryModal';
import { GitHubPublishModal } from './components/modals/GitHubPublishModal';
import { WorkspaceModal } from './components/modals/WorkspaceModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { CreateChildDiagramModal } from './components/modals/CreateChildDiagramModal';
import { SaveSuccessModal } from './components/modals/SaveSuccessModal';
import { ImportErdMode, ImportSqlModal } from './components/modals/ImportSqlModal';
import { GenerateDdlModal } from './components/modals/GenerateDdlModal';
import { ImportLegacyJsonModal, LegacyImportPayload } from './components/modals/ImportLegacyJsonModal';
import { GenerateMindmapModal } from './components/modals/GenerateMindmapModal';
import { GenerateFlowchartModal } from './components/modals/GenerateFlowchartModal';
import { GenerateC4PythonModal, GeneratedC4ProjectResult } from './components/modals/GenerateC4PythonModal';
import { UnsavedChangesModal } from './components/modals/UnsavedChangesModal';
import { WorkspacePrintModal } from './components/modals/WorkspacePrintModal';
import { ImageLightboxModal } from './components/modals/ImageLightboxModal';
import { ExampleFilePreviewModal } from './components/modals/ExampleFilePreviewModal';
import {
  GeneratedExampleFile,
  OPEN_EXAMPLE_FILE_EVENT,
  OpenExampleFileEventDetail,
} from './utils/exampleFiles';
import { NodeImageAttachment } from './types/diagram';
import { workspaceService } from './services/workspaceService';
import { CheckCircle, AlertTriangle, X, Info, Volume2, Square, Loader2 } from 'lucide-react';
import {
  speechManager,
  stopSpeaking,
  ActiveSpeechState,
  TTS_VOICES,
  TtsVoiceName,
} from './utils/textToSpeech';
import { THEMES } from './utils/themeConfig';
import { AggregationsPanel } from './components/aggregations/AggregationsPanel';
import { collectAggregationsFromPageAndChildren, AggregatedItem, AggregationDataType } from './utils/descriptionAggregation';
import { createFishboneExamplePage, createFishboneTemplate } from './utils/fishboneBuilder';
import {
  addDaysIso,
  createMondayGanttExamplePage,
  syncMondayGanttNodeCoords,
  todayIso,
} from './utils/mondayGanttBuilder';
import { ErrorBoundary } from './components/common/ErrorBoundary';

export default function App() {
  // Document state
  const [document, setDocument] = useState<DiagramDocument>(() => {
    const activeWsDiag = workspaceService.getActiveDiagram()?.document;
    return activeWsDiag || offlineSyncService.getCachedDocument() || initialDiagramDocument;
  });

  const activeWorkspaceIdRef = useRef<string>(
    workspaceService.getActiveWorkspace().id || 'workspace1'
  );
  const activeDiagramFilenameRef = useRef<string>(
    workspaceService.getActiveWorkspace().activeDiagramFilename || 'root.json'
  );
  const saveStatusRef = useRef<'idle' | 'saving' | 'saved' | 'unsaved'>('idle');
  const isSwitchingDiagramRef = useRef<boolean>(false);
  const documentRef = useRef<DiagramDocument>(document);
  useEffect(() => {
    documentRef.current = document;
  }, [document]);

  const [scriptEvalVersion, setScriptEvalVersion] = useState(0);
  useEffect(() => {
    const unsub = scriptEvaluationService.subscribe(() => {
      setScriptEvalVersion(v => v + 1);
    });
    return unsub;
  }, []);

  const [speechState, setSpeechState] = useState<ActiveSpeechState>(() => speechManager.getState());
  useEffect(() => {
    return speechManager.subscribe(setSpeechState);
  }, []);

  const [activePageId, setActivePageId] = useState<string>(() => {
    const activeWsDiag = workspaceService.getActiveDiagram()?.document;
    return (
      activeWsDiag?.activePageId ||
      activeWsDiag?.pages?.[0]?.id ||
      offlineSyncService.getCachedDocument()?.activePageId ||
      initialDiagramDocument.activePageId
    );
  });

  // Current User Role (RBAC)
  const [userRole, setUserRole] = useState<UserRole>('admin');

  // Canvas Selection (Supports multi-node selection)
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const setSelectedNodeId = useCallback((id: string | null) => {
    setSelectedNodeIds(id ? [id] : []);
  }, []);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // Inspector visibility
  const [isInspectorOpen, setIsInspectorOpen] = useState(true);

  // Modals state
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('generic');
  const [lastPageByType, setLastPageByType] = useState<Record<string, string>>({});
  const [isVersionsModalOpen, setIsVersionsModalOpen] = useState(false);
  const [isSnapshotCompareOpen, setIsSnapshotCompareOpen] = useState(false);
  const [workspaceSnapshots, setWorkspaceSnapshots] = useState<WorkspaceSnapshot[]>([]);
  const [isLoadingSnapshots, setIsLoadingSnapshots] = useState(false);
  const [isRestApiModalOpen, setIsRestApiModalOpen] = useState(false);
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);
  const [isNewPageModalOpen, setIsNewPageModalOpen] = useState(false);
  const [isWorkspaceModalOpen, setIsWorkspaceModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isSaveSuccessModalOpen, setIsSaveSuccessModalOpen] = useState(false);
  const [isImportSqlModalOpen, setIsImportSqlModalOpen] = useState(false);
  const [isGenerateDdlModalOpen, setIsGenerateDdlModalOpen] = useState(false);
  const [isImportLegacyJsonModalOpen, setIsImportLegacyJsonModalOpen] = useState(false);
  const [isGenerateMindmapModalOpen, setIsGenerateMindmapModalOpen] = useState(false);
  const [isGenerateFlowchartModalOpen, setIsGenerateFlowchartModalOpen] = useState(false);
  const [isGenerateC4ModalOpen, setIsGenerateC4ModalOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'unsaved'>('idle');
  const [isUnsavedModalOpen, setIsUnsavedModalOpen] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  // Aggregations Down Right Side State
  const [isAggregationsOpen, setIsAggregationsOpen] = useState(false);
  const [selectedAggregationFields, setSelectedAggregationFields] = useState<string[]>([]);
  const [showAggregationBadges, setShowAggregationBadges] = useState(true);
  const [aggregationCalcVersion, setAggregationCalcVersion] = useState(0);
  const [hasEvaluatedAggregations, setHasEvaluatedAggregations] = useState(false);
  const [isRecalculatingAggregations, setIsRecalculatingAggregations] = useState(false);
  const [lastAggregationRecalcAt, setLastAggregationRecalcAt] = useState<Date | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<{
    action: () => void | Promise<void>;
    targetName?: string;
  } | null>(null);
  const [activeWs, setActiveWs] = useState(() => workspaceService.getActiveWorkspace());
  const [childModalNode, setChildModalNode] = useState<DiagramNode | null>(null);
  const [lightboxData, setLightboxData] = useState<{
    image: NodeImageAttachment;
    allImages?: NodeImageAttachment[];
  } | null>(null);
  const [imageNotice, setImageNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  useEffect(() => {
    if (imageNotice) {
      const t = setTimeout(() => setImageNotice(null), 4000);
      return () => clearTimeout(t);
    }
  }, [imageNotice]);

  const handleOpenImageLightbox = useCallback((image: NodeImageAttachment, allImages?: NodeImageAttachment[]) => {
    setLightboxData({ image, allImages });
  }, []);

  const [exampleFilePreview, setExampleFilePreview] = useState<{ url: string; label?: string } | null>(null);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<OpenExampleFileEventDetail>).detail;
      if (detail?.url) {
        setExampleFilePreview({ url: detail.url, label: detail.label });
      }
    };
    window.addEventListener(OPEN_EXAMPLE_FILE_EVENT, handler);
    return () => window.removeEventListener(OPEN_EXAMPLE_FILE_EVENT, handler);
  }, []);
  const [navigationHistory, setNavigationHistory] = useState<
    Array<{ filename: string; diagramName: string; pageId?: string; nodeLabel?: string }>
  >([]);

  // Real-time Collaboration & Network Status
  const [collaborators, setCollaborators] = useState<Collaborator[]>(() =>
    collaborationService.getCollaborators()
  );
  const [isOnline, setIsOnline] = useState<boolean>(() => offlineSyncService.isOnline());
  const [isSimulatedOffline, setIsSimulatedOffline] = useState<boolean>(() =>
    offlineSyncService.getSimulatedOffline()
  );
  const [syncQueue, setSyncQueue] = useState<SyncQueueItem[]>(() =>
    offlineSyncService.getQueue()
  );

  // Studio Settings (Themes, Grid, Auto-Save, Shortcuts)
  const [settings, setSettings] = useState<StudioSettings>(() => {
    try {
      const saved = localStorage.getItem('omnimind_settings_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...parsed,
          gridSize: parsed.gridSize === 24 || !parsed.gridSize ? 48 : parsed.gridSize,
        };
      }
      const oldTheme = localStorage.getItem('omnimodel_theme');
      if (oldTheme) {
        return {
          theme: oldTheme as AppTheme,
          gridStyle: 'dots',
          gridSize: 48,
          snapToGrid: true,
          showHoverTooltips: true,
          showCollaborators: false,
          autoSaveInterval: 'instant',
          defaultConnectorType: 'orthogonal',
        };
      }
    } catch {
      // ignore
    }
    return {
      theme: 'dark',
      gridStyle: 'dots',
      gridSize: 48, // Doubled width & height of the canvas dot grid from 24 to 48 (Change 2)
      snapToGrid: true,
      showHoverTooltips: true,
      showCollaborators: false,
      autoSaveInterval: 'instant',
      defaultConnectorType: 'orthogonal',
    };
  });

  // Hydrate settings from persistent server config (outside git repo, in user profile)
  useEffect(() => {
    let isMounted = true;
    workspaceService.fetchPersistentSettings().then(data => {
      if (!isMounted || !data?.settings) return;
      const s = data.settings;
      setSettings(prev => {
        const merged: StudioSettings = {
          ...prev,
          theme: s.theme || prev.theme,
          gridStyle: s.gridStyle || prev.gridStyle,
          gridSize: s.gridSize || prev.gridSize,
          snapToGrid: typeof s.snapToGrid === 'boolean' ? s.snapToGrid : prev.snapToGrid,
          showHoverTooltips: typeof s.showHoverTooltips === 'boolean' ? s.showHoverTooltips : prev.showHoverTooltips,
          showCollaborators: typeof s.showCollaborators === 'boolean' ? s.showCollaborators : prev.showCollaborators,
          autoSaveInterval: s.autoSaveInterval || prev.autoSaveInterval,
          defaultConnectorType: s.defaultConnectorType || prev.defaultConnectorType,
          rootDir: s.rootDir || prev.rootDir,
        };
        try {
          localStorage.setItem('omnimind_settings_v1', JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      });
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const currentThemeDef = THEMES[settings.theme] || THEMES.dark;

  useEffect(() => {
    if (currentThemeDef.isDark) {
      window.document.documentElement.classList.add('dark');
      window.document.documentElement.style.colorScheme = 'dark';
    } else {
      window.document.documentElement.classList.remove('dark');
      window.document.documentElement.style.colorScheme = 'light';
    }
    try {
      localStorage.setItem('omnimind_settings_v1', JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings, currentThemeDef]);

  // Active page accessor
  const currentPage =
    document.pages.find(p => p.id === activePageId) || document.pages[0];

  // Track last opened page by diagram type
  useEffect(() => {
    if (currentPage) {
      setLastPageByType(prev => ({
        ...prev,
        [currentPage.diagramType]: currentPage.id,
      }));
    }
  }, [currentPage]);

  // Set default shape palette category filter to the relevant diagram type when opening workspace/diagram/page (Change 3)
  useEffect(() => {
    if (currentPage?.diagramType) {
      setSelectedCategory(currentPage.diagramType);
    }
  }, [currentPage?.diagramType, activeWs.activeDiagramFilename, activePageId]);

  // Browser-level safety: Prompt if leaving window/tab with unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saveStatus === 'unsaved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus]);

  // Selected nodes accessors
  const selectedNodes =
    currentPage?.nodes.filter(n => selectedNodeIds.includes(n.id)) || [];
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedNodeId = selectedNodes.length === 1 ? selectedNodes[0].id : null;

  // Reset on-demand aggregation evaluation state when flipping workspaces, diagrams, or pages
  useEffect(() => {
    setHasEvaluatedAggregations(false);
    setLastAggregationRecalcAt(null);
  }, [activeWs?.id, activeWs?.activeDiagramFilename, currentPage?.id]);

  // Aggregation results from current page & entire descendant tree (strictly on demand)
  const aggregationResult = React.useMemo(() => {
    if (!currentPage || !hasEvaluatedAggregations) {
      return { groups: [], totalSearchedPages: 0, totalItemsFound: 0 };
    }
    return collectAggregationsFromPageAndChildren(currentPage, document, activeWs, {
      triggerScriptEval: false,
    });
  }, [currentPage, document, activeWs, hasEvaluatedAggregations, scriptEvalVersion, aggregationCalcVersion]);

  const activeSelectedAggregationFields = React.useMemo(() => {
    if (selectedAggregationFields.length === 0) return [];
    const available = new Map(aggregationResult.groups.map(g => [g.name.toLowerCase(), g]));
    const filtered: string[] = [];
    let activeType: AggregationDataType | null = null;
    for (const raw of selectedAggregationFields) {
      const grp = available.get(raw.toLowerCase());
      if (!grp) continue;
      if (!activeType) activeType = grp.type;
      if (grp.type === activeType && !filtered.includes(grp.name)) {
        filtered.push(grp.name);
      }
    }
    return filtered;
  }, [selectedAggregationFields, aggregationResult.groups]);

  const handleToggleAggregationField = useCallback(
    (fieldName: string) => {
      const targetGroup = aggregationResult.groups.find(
        g => g.name.toLowerCase() === fieldName.toLowerCase()
      );
      if (!targetGroup) return;

      let shouldOpenPanel = false;
      setSelectedAggregationFields(prev => {
        const available = new Map(aggregationResult.groups.map(g => [g.name.toLowerCase(), g]));
        const validPrev = prev
          .map(name => available.get(name.toLowerCase()))
          .filter((g): g is NonNullable<typeof g> => Boolean(g));
        const currentType = validPrev[0]?.type || null;

        if (currentType && currentType !== targetGroup.type) {
          shouldOpenPanel = true;
          return [targetGroup.name];
        }

        const alreadySelected = validPrev.some(g => g.name === targetGroup.name);
        if (alreadySelected) {
          return validPrev.filter(g => g.name !== targetGroup.name).map(g => g.name);
        }

        shouldOpenPanel = true;
        return [...validPrev.map(g => g.name), targetGroup.name];
      });

      if (shouldOpenPanel && !isAggregationsOpen) {
        setIsAggregationsOpen(true);
      }
    },
    [aggregationResult.groups, isAggregationsOpen]
  );

  const handleSelectAllAggregationType = useCallback(
    (type: AggregationDataType) => {
      const matching = aggregationResult.groups
        .filter(g => g.type === type)
        .map(g => g.name);
      setSelectedAggregationFields(matching);
      if (matching.length > 0 && !isAggregationsOpen) {
        setIsAggregationsOpen(true);
      }
    },
    [aggregationResult.groups, isAggregationsOpen]
  );

  const handleClearAggregationFields = useCallback(() => {
    setSelectedAggregationFields([]);
  }, []);

  const handleToggleAggregationsPanel = useCallback(() => {
    setIsAggregationsOpen(prev => {
      const next = !prev;
      if (next && activeSelectedAggregationFields.length === 0 && aggregationResult.groups.length > 0) {
        setSelectedAggregationFields([aggregationResult.groups[0].name]);
      }
      return next;
    });
  }, [activeSelectedAggregationFields.length, aggregationResult.groups]);

  // On-demand evaluation & recalculation: reload descendant diagrams, evaluate script expressions, and compute tree totals
  const handleRecalculateAggregations = useCallback(async () => {
    if (!currentPage) return;
    setIsRecalculatingAggregations(true);
    try {
      const wsId = activeWorkspaceIdRef.current || activeWs?.id || 'workspace1';
      const currentFn =
        activeDiagramFilenameRef.current || activeWs?.activeDiagramFilename || 'root.json';

      if (offlineSyncService.isOnline()) {
        await workspaceService
          .preloadAllDiagramsInWorkspace(wsId, {
            forceRefresh: true,
            skipFilename: currentFn,
          })
          .catch(() => {});
      }

      const refreshedWs = workspaceService.getActiveWorkspace();
      const refreshedPage =
        documentRef.current.pages.find(p => p.id === currentPage.id) || currentPage;
      const freshScan = collectAggregationsFromPageAndChildren(
        refreshedPage,
        documentRef.current,
        refreshedWs,
        { triggerScriptEval: false }
      );

      const scriptExprs = freshScan.groups
        .flatMap(g => g.items)
        .filter(item => item.isScriptEvaluated && item.value)
        .map(item => item.value);

      await scriptEvaluationService.refreshAllRates(wsId, scriptExprs);

      setActiveWs({ ...refreshedWs });
      setHasEvaluatedAggregations(true);
      setAggregationCalcVersion(v => v + 1);
      setLastAggregationRecalcAt(new Date());

      if (selectedAggregationFields.length === 0 && freshScan.groups.length > 0) {
        setSelectedAggregationFields([freshScan.groups[0].name]);
      }
    } finally {
      setIsRecalculatingAggregations(false);
    }
  }, [currentPage, activeWs?.id, activeWs?.activeDiagramFilename, selectedAggregationFields.length]);

  // Subscribe to offline sync & collaboration services
  useEffect(() => {
    const unsubOffline = offlineSyncService.subscribe(() => {
      setIsOnline(offlineSyncService.isOnline());
      setIsSimulatedOffline(offlineSyncService.getSimulatedOffline());
      setSyncQueue(offlineSyncService.getQueue());
    });

    const unsubCollab = collaborationService.subscribe(() => {
      setCollaborators(collaborationService.getCollaborators());
    });

    const unsubWs = workspaceService.subscribe(() => {
      setActiveWs({ ...workspaceService.getActiveWorkspace() });
    });

    return () => {
      unsubOffline();
      unsubCollab();
      unsubWs();
    };
  }, []);

  // Fetch initial document from REST API on startup if online
  useEffect(() => {
    async function loadRemoteDoc() {
      if (offlineSyncService.isOnline()) {
        try {
          const ws = workspaceService.getActiveWorkspace();
          const wsId = ws.id;
          const targetFilename = ws.activeDiagramFilename || 'root.json';
          // Try loading from workspace server disk first
          const fileRes = await fetch(`/api/workspaces/${wsId}/files/${targetFilename}`);
          if (fileRes.ok) {
            const data: DiagramDocument = await fileRes.json();
            if (
              activeWorkspaceIdRef.current !== wsId ||
              activeDiagramFilenameRef.current !== targetFilename ||
              saveStatusRef.current === 'unsaved'
            ) {
              return;
            }
            const freshData: DiagramDocument = JSON.parse(JSON.stringify(data));
            documentRef.current = freshData;
            setDocument(freshData);
            if (freshData.pages?.length > 0) {
              setActivePageId(freshData.activePageId || freshData.pages[0].id);
            }
            offlineSyncService.cacheDocument(freshData);
            workspaceService.updateLocalDiagramCache(targetFilename, freshData, wsId);
            return;
          }

          if (targetFilename === 'root.json') {
            const res = await fetch(`/api/diagrams/${initialDiagramDocument.id}`);
            if (res.ok) {
              const data: DiagramDocument = await res.json();
              if (
                activeWorkspaceIdRef.current !== wsId ||
                activeDiagramFilenameRef.current !== targetFilename ||
                saveStatusRef.current === 'unsaved'
              ) {
                return;
              }
              const freshData: DiagramDocument = JSON.parse(JSON.stringify(data));
              documentRef.current = freshData;
              setDocument(freshData);
              if (freshData.pages?.length > 0) {
                setActivePageId(freshData.activePageId || freshData.pages[0].id);
              }
              offlineSyncService.cacheDocument(freshData);
              workspaceService.updateLocalDiagramCache('root.json', freshData, wsId);
            }
          }
        } catch (err) {
          console.warn('Using offline cached document on startup:', err);
        }
      }
    }
    loadRemoteDoc();
  }, []);

  // Save document state in memory and mark unsaved (manual save writes to server disk)
  const persistDocument = useCallback((updatedDoc: DiagramDocument) => {
    documentRef.current = updatedDoc;
    setDocument(updatedDoc);
    saveStatusRef.current = 'unsaved';
    setSaveStatus('unsaved');
    offlineSyncService.cacheDocument(updatedDoc);
    const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
    const filename =
      activeDiagramFilenameRef.current ||
      workspaceService.getActiveWorkspace().activeDiagramFilename ||
      'root.json';
    workspaceService.saveCurrentDiagram(updatedDoc, filename, wsId);
  }, []);

  const handleManualSave = useCallback(async (customTargetFilename?: unknown, customWorkspaceId?: string) => {
    saveStatusRef.current = 'saving';
    setSaveStatus('saving');
    const wsId = customWorkspaceId || activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
    const ws = workspaceService.getStore().workspaces[wsId] || workspaceService.getActiveWorkspace();
    const explicitFilename =
      typeof customTargetFilename === 'string' &&
      customTargetFilename.trim() &&
      !customTargetFilename.includes('[object') &&
      !customTargetFilename.includes('object_Object')
        ? customTargetFilename.trim()
        : null;
    const filename = explicitFilename || activeDiagramFilenameRef.current || ws.activeDiagramFilename || 'root.json';
    const docToSave = JSON.parse(JSON.stringify(documentRef.current));
    workspaceService.saveCurrentDiagram(docToSave, filename, wsId);
    workspaceService.updateLocalDiagramCache(filename, docToSave, wsId);
    // Persist synchronously to server disk
    const result = await workspaceService.saveCurrentDiagramToServer(docToSave, filename, wsId);
    if (!result.success) {
      console.error('[OmniMind App] Save diagram failed:', result.error, result.details);
      saveStatusRef.current = 'unsaved';
      setSaveStatus('unsaved');
      return;
    }
    collaborationService.addActivity(
      'You',
      '#10b981',
      `Saved diagram to ${ws.name}/${filename}`
    );
    saveStatusRef.current = 'saved';
    setSaveStatus('saved');
    setTimeout(() => {
      if (saveStatusRef.current === 'saved') {
        saveStatusRef.current = 'idle';
        setSaveStatus('idle');
      }
    }, 2500);
  }, []);

  // Intercept navigation when there are unsaved changes on the current page (Change 6)
  const requestNavigation = useCallback(
    (action: () => void | Promise<void>, targetName?: string) => {
      if (saveStatus === 'unsaved') {
        setPendingNavigation({ action, targetName });
        setIsUnsavedModalOpen(true);
      } else {
        action();
      }
    },
    [saveStatus]
  );

  const handleSaveAndContinue = useCallback(async () => {
    await handleManualSave();
    setIsUnsavedModalOpen(false);
    if (pendingNavigation) {
      const act = pendingNavigation.action;
      setPendingNavigation(null);
      await act();
    }
  }, [handleManualSave, pendingNavigation]);

  const handleDiscardAndContinue = useCallback(async () => {
    setIsUnsavedModalOpen(false);
    saveStatusRef.current = 'idle';
    setSaveStatus('idle');
    if (pendingNavigation) {
      const act = pendingNavigation.action;
      setPendingNavigation(null);
      await act();
    }
  }, [pendingNavigation]);

  const handleCancelNavigation = useCallback(() => {
    setIsUnsavedModalOpen(false);
    setPendingNavigation(null);
  }, []);

  // Update nodes for current page
  const handleUpdateNodes = useCallback(
    (newNodes: DiagramNode[]) => {
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, nodes: newNodes } : page
      );
      persistDocument({ ...document, pages: updatedPages });
    },
    [document, currentPage, persistDocument]
  );

  const handleUpdatePageNodesAndEdges = useCallback(
    (newNodes: DiagramNode[], newEdges: DiagramEdge[]) => {
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, nodes: newNodes, edges: newEdges } : page
      );
      persistDocument({ ...document, pages: updatedPages });
    },
    [document, currentPage, persistDocument]
  );

  // Update single node
  const handleUpdateSingleNode = useCallback(
    (updatedNode: DiagramNode) => {
      const updatedNodes = currentPage.nodes.map(n =>
        n.id === updatedNode.id ? updatedNode : n
      );
      handleUpdateNodes(updatedNodes);
    },
    [currentPage, handleUpdateNodes]
  );

  // Delete single node & connected edges
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const updatedNodes = currentPage.nodes.filter(n => n.id !== nodeId);
      const updatedEdges = currentPage.edges.filter(
        e => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId
      );
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id
          ? { ...page, nodes: updatedNodes, edges: updatedEdges }
          : page
      );
      persistDocument({ ...document, pages: updatedPages });
      setSelectedNodeIds(prev => prev.filter(id => id !== nodeId));
    },
    [document, currentPage, persistDocument]
  );

  // Batch delete multiple nodes & connected edges (Change 3)
  const handleDeleteNodes = useCallback(
    (nodeIds: string[]) => {
      const updatedNodes = currentPage.nodes.filter(n => !nodeIds.includes(n.id));
      const updatedEdges = currentPage.edges.filter(
        e => !nodeIds.includes(e.sourceNodeId) && !nodeIds.includes(e.targetNodeId)
      );
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id
          ? { ...page, nodes: updatedNodes, edges: updatedEdges }
          : page
      );
      persistDocument({ ...document, pages: updatedPages });
      setSelectedNodeIds(prev => prev.filter(id => !nodeIds.includes(id)));
    },
    [document, currentPage, persistDocument]
  );

  // Add edge connector
  const handleAddEdge = useCallback(
    (newEdge: DiagramEdge) => {
      const updatedEdges = [...currentPage.edges, newEdge];
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, edges: updatedEdges } : page
      );
      persistDocument({ ...document, pages: updatedPages });
    },
    [document, currentPage, persistDocument]
  );

  // Update edge connector (Change 1: Flip connector style)
  const handleUpdateEdge = useCallback(
    (updatedEdge: DiagramEdge) => {
      const updatedEdges = currentPage.edges.map(e =>
        e.id === updatedEdge.id ? updatedEdge : e
      );
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, edges: updatedEdges } : page
      );
      persistDocument({ ...document, pages: updatedPages });
    },
    [document, currentPage, persistDocument]
  );

  // Delete single edge
  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const updatedEdges = currentPage.edges.filter(e => e.id !== edgeId);
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, edges: updatedEdges } : page
      );
      persistDocument({ ...document, pages: updatedPages });
      if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
    },
    [document, currentPage, selectedEdgeId, persistDocument]
  );

  // Delete selected element (nodes or edge)
  const handleDeleteSelected = useCallback(() => {
    if (selectedNodeIds.length > 0) {
      handleDeleteNodes(selectedNodeIds);
    } else if (selectedEdgeId) {
      const updatedEdges = currentPage.edges.filter(e => e.id !== selectedEdgeId);
      const updatedPages = document.pages.map(page =>
        page.id === currentPage.id ? { ...page, edges: updatedEdges } : page
      );
      persistDocument({ ...document, pages: updatedPages });
      setSelectedEdgeId(null);
    }
  }, [selectedNodeIds, selectedEdgeId, currentPage, handleDeleteNodes, document, persistDocument]);

  // Drop or add new shape from template
  const handleDropNewShape = useCallback(
    (templateId: string, canvasX: number, canvasY: number) => {
      const template = SHAPE_TEMPLATES.find(t => t.id === templateId);
      if (!template) return;

      const newNode: DiagramNode = {
        ...JSON.parse(JSON.stringify(template.defaultNode)),
        id: `node-${Date.now()}`,
        x: canvasX,
        y: canvasY,
      };

      // When adding Monday Gantt shapes from sidebar onto a gantt-monday page, wire dates & group parent
      if (currentPage.diagramType === 'gantt-monday' && templateId.startsWith('gantt-monday-')) {
        const groups = currentPage.nodes.filter(n => n.type === 'gantt-group');
        const tasks = currentPage.nodes.filter(
          n => n.type === 'gantt-task' || n.type === 'gantt-milestone'
        );
        if (templateId === 'gantt-monday-group') {
          newNode.data = {
            ...(newNode.data || {}),
            order: groups.length,
          };
          const updatedNodes = syncMondayGanttNodeCoords([...currentPage.nodes, newNode]);
          handleUpdateNodes(updatedNodes);
          setSelectedNodeId(newNode.id);
          return;
        }
        const targetGroup =
          groups.find(g => g.id === selectedNodeId) || groups[groups.length - 1];
        const today = todayIso();
        const isMilestone = templateId === 'gantt-monday-milestone';
        newNode.parentId = targetGroup?.id;
        newNode.data = {
          ...(newNode.data || {}),
          startDate: today,
          endDate: isMilestone ? today : addDaysIso(today, 4),
          duration: isMilestone ? 1 : 5,
          isMilestone,
          order: tasks.length,
        };
        if (targetGroup) {
          const grpColor = targetGroup.data?.color || targetGroup.style?.stroke || '#4088fc';
          newNode.style = { ...newNode.style, fill: grpColor, stroke: grpColor };
        }
        const updatedNodes = syncMondayGanttNodeCoords([...currentPage.nodes, newNode]);
        handleUpdateNodes(updatedNodes);
        setSelectedNodeId(newNode.id);
        return;
      }

      // Mind map nodes default to Gradual Darkening Fill (Change 7)
      if (currentPage.diagramType === 'mindmap') {
        newNode.style = {
          ...newNode.style,
          gradient: true,
        };
      }

      // Check if dropped inside a container group
      const enclosingGroup = currentPage.nodes.find(
        g =>
          g.isGroup &&
          canvasX >= g.x &&
          canvasY >= g.y &&
          canvasX + newNode.width <= g.x + g.width &&
          canvasY + newNode.height <= g.y + g.height
      );

      if (enclosingGroup) {
        newNode.parentId = enclosingGroup.id;
      }

      const updatedNodes = [...currentPage.nodes, newNode];
      handleUpdateNodes(updatedNodes);
      setSelectedNodeId(newNode.id);
      setIsInspectorOpen(true);
    },
    [currentPage, handleUpdateNodes, selectedNodeId]
  );

  // Add or paste an image file into a targeted Image node, selected node, or as a new Image node
  const handleAddImageFile = useCallback(
    async (
      file: File,
      options?: { targetNodeId?: string; forceNewNode?: boolean; canvasX?: number; canvasY?: number }
    ) => {
      const readAsDataUrl = (f: File): Promise<string> =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(f);
        });

      let localDataUrl = '';
      try {
        localDataUrl = await readAsDataUrl(file);
      } catch {
        localDataUrl = URL.createObjectURL(file);
      }

      const cleanName = file.name.replace(/\.[^/.]+$/, '') || 'Pasted Image';
      const tempId = `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const currentAttachment: NodeImageAttachment = {
        id: tempId,
        filename: file.name,
        title: cleanName,
        url: localDataUrl,
        size: file.size,
        mimeType: file.type || 'image/png',
        uploadedAt: new Date().toISOString(),
      };

      const latestDoc = documentRef.current;
      const latestPage = latestDoc.pages.find(p => p.id === activePageId) || latestDoc.pages[0];
      const targetNodeId = options?.targetNodeId ?? (!options?.forceNewNode ? selectedNode?.id : undefined);
      const targetNode = targetNodeId ? latestPage?.nodes.find(n => n.id === targetNodeId) : undefined;
      const resolvedNodeId = targetNode ? targetNode.id : `node-img-${Date.now()}`;

      if (targetNode) {
        const isGenericImgTitle = targetNode.label === 'Image Model' || targetNode.label === 'Image Attachment';
        const hadNoImages = !targetNode.images || targetNode.images.length === 0;
        const nextNodes = latestPage.nodes.map(n => {
          if (n.id !== targetNode.id) return n;
          return {
            ...n,
            ...(hadNoImages && isGenericImgTitle ? { label: cleanName } : {}),
            images: [...(n.images || []), currentAttachment],
          };
        });
        const nextPages = latestDoc.pages.map(p => (p.id === latestPage.id ? { ...p, nodes: nextNodes } : p));
        persistDocument({ ...latestDoc, pages: nextPages });
        setSelectedNodeIds([targetNode.id]);
        setIsInspectorOpen(true);
      } else {
        const dropX = options?.canvasX ?? 240;
        const dropY = options?.canvasY ?? 200;
        const newNode: DiagramNode = {
          id: resolvedNodeId,
          type: 'image',
          label: cleanName,
          x: dropX,
          y: dropY,
          width: 180,
          height: 135,
          style: {
            fill: '#0f172a',
            stroke: '#38bdf8',
            strokeWidth: 2,
            textColor: '#f8fafc',
            rounded: 10,
          },
          data: {
            isImageNode: true,
            displayAsImagePreview: true,
          },
          images: [currentAttachment],
          documentation: {
            description: `Image: ${file.name}\nStored in workspace images/ folder. Displays as a compact image card; click expand to view full size.`,
            tags: ['Image'],
            status: 'approved',
          },
        };

        const nextPages = latestDoc.pages.map(p =>
          p.id === latestPage.id ? { ...p, nodes: [...latestPage.nodes, newNode] } : p
        );
        persistDocument({ ...latestDoc, pages: nextPages });
        setSelectedNodeIds([resolvedNodeId]);
        setIsInspectorOpen(true);
      }

      setSaveStatus('saving');

      // Persist image file to <workspace>/images/ and replace temporary dataUrl with workspace image URL
      try {
        const wsId = activeWorkspaceIdRef.current || activeWs.id;
        const uploaded = await workspaceService.uploadWorkspaceImage(wsId, file);
        const docAfterUpload = documentRef.current;
        const pageAfterUpload = docAfterUpload.pages.find(p => p.id === latestPage.id);
        if (pageAfterUpload) {
          const syncedNodes = pageAfterUpload.nodes.map(n => {
            if (n.id !== resolvedNodeId) return n;
            const currentImgs = n.images || [];
            const hasTemp = currentImgs.some(img => img.id === tempId);
            const nextImgs = hasTemp
              ? currentImgs.map(img => (img.id === tempId ? uploaded : img))
              : [...currentImgs, uploaded];
            return {
              ...n,
              images: nextImgs,
            };
          });
          const syncedPages = docAfterUpload.pages.map(p =>
            p.id === pageAfterUpload.id ? { ...p, nodes: syncedNodes } : p
          );
          persistDocument({ ...docAfterUpload, pages: syncedPages });
        }

        setSaveStatus('unsaved');
        setImageNotice({
          type: 'success',
          message: `Image "${uploaded.filename}" saved to workspace images/ folder!`,
        });
      } catch (err: any) {
        console.warn('Server image upload had an issue, kept local image on canvas:', err);
        setSaveStatus('unsaved');
        setImageNotice({
          type: 'info',
          message: `Image added to canvas using local data (Server: ${err?.message || 'saved locally'}).`,
        });
      }
    },
    [activeWs.id, activePageId, selectedNode, persistDocument]
  );

  const handleAddExistingImage = useCallback(
    (
      img: { filename: string; url: string; size: number },
      options?: { canvasX?: number; canvasY?: number; forceNewNode?: boolean }
    ) => {
      const newAttachment: NodeImageAttachment = {
        id: `img_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        filename: img.filename,
        title: img.filename.replace(/\.[^/.]+$/, ''),
        url: img.url,
        size: img.size,
        uploadedAt: new Date().toISOString(),
      };

      if (selectedNode && !options?.forceNewNode) {
        const updatedImages = [...(selectedNode.images || []), newAttachment];
        handleUpdateSingleNode({
          ...selectedNode,
          images: updatedImages,
        });
        setIsInspectorOpen(true);
      } else {
        const cleanName = img.filename.replace(/\.[^/.]+$/, '');
        const newNodeId = `node-img-${Date.now()}`;
        const newNode: DiagramNode = {
          id: newNodeId,
          type: 'image',
          label: cleanName,
          x: options?.canvasX ?? 240,
          y: options?.canvasY ?? 200,
          width: 160,
          height: 125,
          style: {
            fill: '#0f172a',
            stroke: '#38bdf8',
            strokeWidth: 2,
            textColor: '#f8fafc',
            rounded: 10,
          },
          data: {
            isImageNode: true,
            displayAsImagePreview: true,
          },
          images: [newAttachment],
          documentation: {
            description: `Image: ${img.filename}\nStored in workspace images/ folder. Displays as a compact image card; click expand to view full size.`,
            tags: ['Image'],
            status: 'approved',
          },
        };

        handleUpdateNodes([...currentPage.nodes, newNode]);
        setSelectedNodeIds([newNodeId]);
        setIsInspectorOpen(true);
      }
    },
    [selectedNode, handleUpdateSingleNode, handleUpdateNodes, currentPage.nodes]
  );

  // Drill-down into a child page (Sub-Process Navigation)
  const handleDrillDown = useCallback(
    (pageId: string) => {
      const targetPage = document.pages.find(p => p.id === pageId);
      if (targetPage) {
        requestNavigation(() => {
          setActivePageId(pageId);
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
          collaborationService.addActivity(
            'You',
            '#3b82f6',
            `Drilled down into '${targetPage.title}'`
          );
        }, targetPage.title);
      }
    },
    [document, requestNavigation]
  );

  // Create new page (populates Fishbone pages with the illustrated Customer Churn example)
  const handleCreatePage = useCallback(
    (title: string, diagramType: DiagramType, parentId?: string, description?: string) => {
      const newPage: DiagramPage =
        diagramType === 'fishbone'
          ? createFishboneExamplePage({
              pageId: `page-${Date.now()}`,
              title: title || 'High Customer Churn Rate (Fishbone)',
              parentId,
              description: description || undefined,
            })
          : diagramType === 'gantt-monday'
          ? createMondayGanttExamplePage({
              pageId: `page-${Date.now()}`,
              title: title || 'Project Roadmap (Monday Gantt)',
              parentId,
              description: description || undefined,
            })
          : {
              id: `page-${Date.now()}`,
              title,
              diagramType,
              parentId,
              description: description || '',
              nodes: [],
              edges: [],
              viewport: { x: 50, y: 50, zoom: 1 },
            };

      const updatedPages = [...document.pages, newPage];
      const updatedDoc = {
        ...document,
        pages: updatedPages,
        activePageId: newPage.id,
      };
      setActivePageId(newPage.id);
      setSelectedCategory(diagramType);
      persistDocument(updatedDoc);
    },
    [document, persistDocument]
  );

  // Insert an authentic Ishikawa Fishbone skeleton onto the current page
  const handleInsertFishboneTemplate = useCallback(() => {
    if (!currentPage || userRole === 'viewer') return;
    const maxY = currentPage.nodes.reduce((acc, n) => Math.max(acc, n.y + n.height), 0);
    const offsetY = currentPage.nodes.length > 0 ? maxY + 80 : 0;
    const { nodes: fbNodes, edges: fbEdges } = createFishboneTemplate({
      offsetY,
    });
    const updatedPages = document.pages.map(p =>
      p.id === currentPage.id
        ? {
            ...p,
            nodes: [...p.nodes, ...fbNodes],
            edges: [...p.edges, ...fbEdges],
            viewport: currentPage.nodes.length === 0 ? { x: 30, y: 30, zoom: 0.72 } : p.viewport,
          }
        : p
    );
    persistDocument({ ...document, pages: updatedPages });
    collaborationService.addActivity('You', '#f97316', `Inserted Fishbone example onto '${currentPage.title}'`);
  }, [currentPage, document, persistDocument, userRole]);

  // Delete an existing page (at least 1 page must remain in the diagram)
  const handleDeletePage = useCallback(
    (pageId: string) => {
      if (userRole === 'viewer' || document.pages.length <= 1) return;
      const targetIndex = document.pages.findIndex(p => p.id === pageId);
      if (targetIndex === -1) return;
      const deletedPage = document.pages[targetIndex];

      const remainingPages = document.pages
        .filter(p => p.id !== pageId)
        .map(p => ({
          ...p,
          parentId: p.parentId === pageId ? undefined : p.parentId,
          nodes: p.nodes.map(n =>
            n.drilldownPageId === pageId ? { ...n, drilldownPageId: undefined } : n
          ),
        }));

      const nextActivePage =
        activePageId === pageId
          ? remainingPages[Math.min(targetIndex, remainingPages.length - 1)]
          : remainingPages.find(p => p.id === activePageId) || remainingPages[0];

      if (activePageId === pageId) {
        setActivePageId(nextActivePage.id);
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setSelectedCategory(nextActivePage.diagramType);
      }

      persistDocument({
        ...document,
        pages: remainingPages,
        activePageId: nextActivePage.id,
      });

      collaborationService.addActivity(
        'You',
        '#f43f5e',
        `Deleted diagram page "${deletedPage.title}"`
      );
    },
    [document, activePageId, userRole, persistDocument]
  );

  // Import ERD from SQL file (ERwin / PostgreSQL DDL)
  const handleImportErd = useCallback(
    (
      importedNodes: DiagramNode[],
      importedEdges: DiagramEdge[],
      mode: ImportErdMode,
      newPageTitle?: string
    ) => {
      if (mode === 'new_page') {
        const pageTitle = newPageTitle?.trim() || 'PostgreSQL ERD';
        const newPage: DiagramPage = {
          id: `page-${Date.now()}`,
          title: pageTitle,
          diagramType: 'erd',
          nodes: importedNodes,
          edges: importedEdges,
          viewport: { x: 50, y: 50, zoom: 1 },
        };
        const updatedDoc = {
          ...document,
          pages: [...document.pages, newPage],
          activePageId: newPage.id,
        };
        setActivePageId(newPage.id);
        setSelectedCategory('erd');
        persistDocument(updatedDoc);
        collaborationService.addActivity(
          'You',
          '#0284c7',
          `Created ERD page "${pageTitle}" with ${importedNodes.length} tables from SQL`
        );
        return;
      }

      if (mode === 'replace') {
        const updatedPages = document.pages.map(page =>
          page.id === currentPage.id
            ? {
                ...page,
                diagramType: 'erd' as DiagramType,
                nodes: importedNodes,
                edges: importedEdges,
              }
            : page
        );
        persistDocument({ ...document, pages: updatedPages });
        setSelectedCategory('erd');
        collaborationService.addActivity(
          'You',
          '#0284c7',
          `Replaced ERD with ${importedNodes.length} tables from ERwin PostgreSQL SQL`
        );
        return;
      }

      if (mode === 'append') {
        const updatedPages = document.pages.map(page =>
          page.id === currentPage.id
            ? {
                ...page,
                diagramType: 'erd' as DiagramType,
                nodes: importedNodes,
                edges: importedEdges,
              }
            : page
        );
        persistDocument({ ...document, pages: updatedPages });
        setSelectedCategory('erd');
        const erdCount = importedNodes.filter(n => n.type === 'erd-entity').length;
        collaborationService.addActivity(
          'You',
          '#10b981',
          `Appended / updated ERD entities (${erdCount} tables) from SQL DDL`
        );
      }
    },
    [document, currentPage, persistDocument]
  );

  // Import earlier-version JSON page ({ nodes, links }) into an equivalent page or diagram
  const handleImportLegacyJson = useCallback(
    async (payload: LegacyImportPayload) => {
      const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
      let createdChildCount = 0;

      // Optionally create empty child diagram files for any targetPage references that don't exist yet
      if (payload.createMissingChildDiagrams && payload.targetPages.length > 0) {
        for (const tp of payload.targetPages) {
          if (!workspaceService.filenameExists(tp.filename, wsId)) {
            const childDoc = workspaceService.createDiagram(
              tp.filename,
              tp.title,
              undefined,
              payload.diagramType,
              true
            );
            workspaceService.saveCurrentDiagramToServer(childDoc, tp.filename, wsId).catch(() => {});
            createdChildCount++;
          }
        }
      }

      if (payload.mode === 'new_diagram') {
        const requestedName = payload.newDiagramFilename || 'imported_page.json';
        const safeFilename = workspaceService.filenameExists(requestedName, wsId)
          ? workspaceService.getUniqueFilename(requestedName, wsId)
          : workspaceService.normalizeFilename(requestedName);
        const docTitle = payload.newPageTitle?.trim() || safeFilename.replace(/\.json$/i, '');

        let newDoc: DiagramDocument;
        if (payload.modernDocument) {
          newDoc = JSON.parse(JSON.stringify(payload.modernDocument));
          newDoc.name = docTitle;
          workspaceService.createDiagram(safeFilename, docTitle, newDoc);
        } else {
          newDoc = workspaceService.createDiagram(
            safeFilename,
            docTitle,
            undefined,
            payload.diagramType,
            true
          );
          const firstPage = newDoc.pages[0];
          firstPage.title = docTitle;
          firstPage.diagramType = payload.diagramType;
          firstPage.nodes = payload.nodes;
          firstPage.edges = payload.edges;
          workspaceService.saveCurrentDiagram(newDoc, safeFilename, wsId);
        }

        await workspaceService.saveCurrentDiagramToServer(newDoc, safeFilename, wsId);
        workspaceService.setActiveDiagram(safeFilename);

        activeDiagramFilenameRef.current = safeFilename;
        documentRef.current = newDoc;
        saveStatusRef.current = 'idle';
        setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: safeFilename });
        setDocument(newDoc);
        offlineSyncService.cacheDocument(newDoc);
        setSaveStatus('idle');
        if (newDoc.pages.length > 0) {
          setActivePageId(newDoc.activePageId || newDoc.pages[0].id);
          setSelectedCategory(newDoc.pages[0].diagramType);
        }
        setSelectedNodeIds(payload.nodes.map(n => n.id));
        setSelectedEdgeId(null);

        setImageNotice({
          type: 'success',
          message: `Imported ${payload.nodes.length} nodes into "${safeFilename}"${
            createdChildCount > 0 ? ` and created ${createdChildCount} child diagram placeholder(s)` : ''
          }.`,
        });
        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Imported legacy JSON into diagram file "${safeFilename}" (${payload.nodes.length} nodes)`
        );
        return;
      }

      if (payload.mode === 'new_page') {
        const pageTitle = payload.newPageTitle?.trim() || 'Imported Legacy Page';
        const newPage: DiagramPage = {
          id: `page-legacy-${Date.now()}`,
          title: pageTitle,
          diagramType: payload.diagramType,
          nodes: payload.nodes,
          edges: payload.edges,
          viewport: { x: 40, y: 40, zoom: 1 },
        };
        const updatedDoc: DiagramDocument = {
          ...document,
          pages: [...document.pages, newPage],
          activePageId: newPage.id,
        };
        setActivePageId(newPage.id);
        setSelectedCategory(payload.diagramType);
        setSelectedNodeIds(payload.nodes.map(n => n.id));
        setSelectedEdgeId(null);
        persistDocument(updatedDoc);
        if (createdChildCount > 0) {
          setActiveWs({ ...workspaceService.getActiveWorkspace() });
        }
        setImageNotice({
          type: 'success',
          message: `Created page "${pageTitle}" with ${payload.nodes.length} nodes and ${payload.edges.length} links${
            createdChildCount > 0 ? ` (+${createdChildCount} child diagram placeholder(s))` : ''
          }.`,
        });
        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Imported legacy JSON as new page "${pageTitle}" (${payload.nodes.length} nodes)`
        );
        return;
      }

      if (payload.mode === 'replace') {
        const updatedPages = document.pages.map(page =>
          page.id === currentPage.id
            ? {
                ...page,
                diagramType: payload.diagramType,
                nodes: payload.nodes,
                edges: payload.edges,
              }
            : page
        );
        persistDocument({ ...document, pages: updatedPages });
        setSelectedCategory(payload.diagramType);
        setSelectedNodeIds(payload.nodes.map(n => n.id));
        setSelectedEdgeId(null);
        if (createdChildCount > 0) {
          setActiveWs({ ...workspaceService.getActiveWorkspace() });
        }
        setImageNotice({
          type: 'success',
          message: `Imported ${payload.nodes.length} nodes and ${payload.edges.length} links onto "${currentPage.title}"${
            createdChildCount > 0 ? ` (+${createdChildCount} child diagram placeholder(s))` : ''
          }.`,
        });
        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Replaced "${currentPage.title}" with legacy JSON (${payload.nodes.length} nodes)`
        );
        return;
      }

      if (payload.mode === 'append') {
        let maxBottomY = 0;
        for (const n of currentPage.nodes) {
          if (n.y + n.height > maxBottomY) maxBottomY = n.y + n.height;
        }
        const minImportY = payload.nodes.reduce((m, n) => Math.min(m, n.y), Infinity);
        const offsetY =
          currentPage.nodes.length > 0 && Number.isFinite(minImportY)
            ? Math.max(0, maxBottomY + 80 - minImportY)
            : 0;

        const shiftedNodes = payload.nodes.map(n => ({
          ...n,
          y: n.y + offsetY,
        }));
        const updatedPages = document.pages.map(page =>
          page.id === currentPage.id
            ? {
                ...page,
                nodes: [...page.nodes, ...shiftedNodes],
                edges: [...page.edges, ...payload.edges],
              }
            : page
        );
        persistDocument({ ...document, pages: updatedPages });
        setSelectedNodeIds(shiftedNodes.map(n => n.id));
        setSelectedEdgeId(null);
        if (createdChildCount > 0) {
          setActiveWs({ ...workspaceService.getActiveWorkspace() });
        }
        setImageNotice({
          type: 'success',
          message: `Appended ${shiftedNodes.length} nodes and ${payload.edges.length} links to "${currentPage.title}"${
            createdChildCount > 0 ? ` (+${createdChildCount} child diagram placeholder(s))` : ''
          }.`,
        });
        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Appended ${shiftedNodes.length} nodes from legacy JSON to "${currentPage.title}"`
        );
      }
    },
    [document, currentPage, persistDocument]
  );

  // Flip between diagram types: Show last one open, or generate starter example!
  const handleFlipDiagramType = useCallback(
    (type: DiagramType) => {
      requestNavigation(() => {
        // 1. If we have a recorded last-opened page of this type that still exists:
        const lastId = lastPageByType[type];
        const existingLast = document.pages.find(p => p.id === lastId);
        if (existingLast) {
          setActivePageId(existingLast.id);
          setSelectedCategory(type);
          collaborationService.addActivity(
            'You',
            '#3b82f6',
            `Flipped to last visited ${type.toUpperCase()} page`
          );
          return;
        }

        // 2. Or check if any page of this type exists in document.pages:
        const existingAny = document.pages.find(p => p.diagramType === type);
        if (existingAny) {
          setActivePageId(existingAny.id);
          setSelectedCategory(type);
          collaborationService.addActivity(
            'You',
            '#3b82f6',
            `Switched to ${existingAny.title}`
          );
          return;
        }

        // 3. Otherwise, create a new diagram page for this type (Fishbone & Monday Gantt get populated with examples)
        const newPage: DiagramPage =
          type === 'fishbone'
            ? createFishboneExamplePage({ pageId: `page-${type}-${Date.now()}` })
            : type === 'gantt-monday'
            ? createMondayGanttExamplePage({ pageId: `page-${type}-${Date.now()}` })
            : {
                id: `page-${type}-${Date.now()}`,
                title: `${type.toUpperCase()} Diagram`,
                diagramType: type,
                description: '',
                nodes: [],
                edges: [],
                viewport: { x: 50, y: 50, zoom: 1 },
              };
        const updatedPages = [...document.pages, newPage];
        const updatedDoc = {
          ...document,
          pages: updatedPages,
          activePageId: newPage.id,
        };
        persistDocument(updatedDoc);
        setActivePageId(newPage.id);
        setSelectedCategory(type);
        setLastPageByType(prev => ({ ...prev, [type]: newPage.id }));
        collaborationService.addActivity(
          'You',
          '#10b981',
          type === 'fishbone'
            ? 'Created Fishbone diagram with example'
            : type === 'gantt-monday'
            ? 'Created Monday.com Gantt board with example'
            : `Created empty ${type.toUpperCase()} diagram`
        );
      }, type.toUpperCase());
    },
    [document, lastPageByType, persistDocument, requestNavigation]
  );

  const refreshWorkspaceSnapshots = useCallback(async (wsId?: string) => {
    const targetWsId = wsId || activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
    setIsLoadingSnapshots(true);
    try {
      const list = await workspaceService.listWorkspaceSnapshots(targetWsId);
      setWorkspaceSnapshots(list);
    } finally {
      setIsLoadingSnapshots(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspaceSnapshots(activeWs.id);
  }, [activeWs.id, refreshWorkspaceSnapshots]);

  useEffect(() => {
    if (isVersionsModalOpen || isSnapshotCompareOpen) {
      void refreshWorkspaceSnapshots(activeWs.id);
    }
  }, [isVersionsModalOpen, isSnapshotCompareOpen, activeWs.id, refreshWorkspaceSnapshots]);

  // Full-workspace snapshot creation (Standard Backup / Materialized / Both)
  const handleCreateWorkspaceSnapshot = useCallback(
    async (params: {
      name: string;
      description: string;
      summary: string;
      mode: 'both' | 'materialized' | 'standard';
    }) => {
      const wsId = activeWorkspaceIdRef.current || activeWs.id || 'workspace1';
      const activeFn = activeDiagramFilenameRef.current || activeWs.activeDiagramFilename || 'root.json';
      const created = await workspaceService.createWorkspaceSnapshot({
        workspaceId: wsId,
        name: params.name,
        description: params.description,
        changesSummary: params.summary,
        mode: params.mode,
        createdBy: userRole === 'admin' ? 'Sarah Chen (Lead Architect)' : 'Current User',
        activeDocument: documentRef.current,
        activeDiagramFilename: activeFn,
        activePageId,
      });
      await refreshWorkspaceSnapshots(wsId);
      setActiveWs({ ...workspaceService.getActiveWorkspace() });

      const matSnap = created.find(s => s.kind === 'materialized');
      const countText = created.length === 2 ? 'Backup + Materialized snapshot pair' : `${created[0]?.kind || 'workspace'} snapshot`;
      setImageNotice({
        type: 'success',
        message: matSnap
          ? `Saved ${countText} (${matSnap.stats.diagramCount} files, ${matSnap.stats.evaluatedScriptCount} scripts evaluated).`
          : `Saved ${countText} across ${created[0]?.stats?.diagramCount ?? 1} workspace file(s).`,
      });
    },
    [activeWs.id, activeWs.activeDiagramFilename, activePageId, userRole, refreshWorkspaceSnapshots]
  );

  // Restore full workspace snapshot (with option for formulas vs frozen values)
  const handleRestoreWorkspaceSnapshot = useCallback(
    async (snapshotId: string, restoreMode: 'formulas' | 'frozen') => {
      const wsId = activeWorkspaceIdRef.current || activeWs.id || 'workspace1';
      try {
        const result = await workspaceService.restoreWorkspaceSnapshot(snapshotId, {
          workspaceId: wsId,
          restoreMode,
        });
        const freshDoc: DiagramDocument = JSON.parse(JSON.stringify(result.restoredDocument));
        activeWorkspaceIdRef.current = wsId;
        activeDiagramFilenameRef.current = result.restoredFilename;
        documentRef.current = freshDoc;
        saveStatusRef.current = 'idle';

        setActiveWs({ ...result.workspace, activeDiagramFilename: result.restoredFilename });
        setDocument(freshDoc);
        offlineSyncService.cacheDocument(freshDoc);
        setSaveStatus('idle');
        setNavigationHistory([]);
        setActivePageId(result.restoredPageId);
        if (freshDoc.pages?.[0]?.diagramType) {
          setSelectedCategory(freshDoc.pages[0].diagramType);
        }
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setIsVersionsModalOpen(false);
        setImageNotice({
          type: 'success',
          message: `Restored ${result.restoredCount} workspace diagram file(s)${restoreMode === 'frozen' ? ' with frozen snapshot values' : ''}.`,
        });
      } catch (err: any) {
        setImageNotice({
          type: 'error',
          message: err?.message || 'Failed to restore workspace snapshot.',
        });
      }
    },
    [activeWs.id, setSelectedNodeId]
  );

  const handleDeleteWorkspaceSnapshot = useCallback(
    async (snapshotId: string) => {
      const wsId = activeWorkspaceIdRef.current || activeWs.id || 'workspace1';
      await workspaceService.deleteWorkspaceSnapshot(snapshotId, wsId);
      await refreshWorkspaceSnapshots(wsId);
    },
    [activeWs.id, refreshWorkspaceSnapshots]
  );

  // Legacy single-file version restore fallback
  const handleRestoreVersion = useCallback(
    async (versionId: string) => {
      const targetVersion = document.versions.find(v => v.id === versionId);
      if (!targetVersion) return;

      const restoredPages = JSON.parse(
        JSON.stringify(targetVersion.snapshot.pages)
      );
      const restoredDoc: DiagramDocument = {
        ...document,
        pages: restoredPages,
        activePageId: targetVersion.snapshot.activePageId || restoredPages[0].id,
      };

      setActivePageId(restoredDoc.activePageId);
      persistDocument(restoredDoc);
      setIsVersionsModalOpen(false);
    },
    [document, persistDocument]
  );

  // Open Child Diagram creation/linking modal for a node (Change 4)
  const handleOpenChildDiagramModal = useCallback((node: DiagramNode) => {
    setChildModalNode(node);
  }, []);

  // Link child diagram info to a node (supporting multiple child diagrams per node)
  const handleLinkChildDiagram = useCallback(
    (nodeId: string, filename: string, title: string, childType: DiagramType) => {
      const updatedNodes = currentPage.nodes.map(n => {
        if (n.id !== nodeId) return n;
        const currentChildren = getNodeChildDiagrams(n);
        const existingIdx = currentChildren.findIndex(c => c.filename === filename);
        const newRef: ChildDiagramRef = {
          id: existingIdx >= 0
            ? currentChildren[existingIdx].id
            : `child_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          filename,
          title: title || filename,
          diagramType: childType,
          createdAt: new Date().toISOString(),
        };
        const nextChildren = existingIdx >= 0
          ? currentChildren.map((c, i) => (i === existingIdx ? newRef : c))
          : [...currentChildren, newRef];

        return {
          ...n,
          childDiagrams: nextChildren,
          childDiagramFilename: filename,
          childDiagramTitle: title,
          childDiagramType: childType,
        };
      });
      handleUpdateNodes(updatedNodes);
    },
    [currentPage, handleUpdateNodes]
  );

  // Unlink a specific child diagram from a node
  const handleUnlinkChildDiagram = useCallback(
    (nodeId: string, filename?: string) => {
      const updatedNodes = currentPage.nodes.map(n => {
        if (n.id !== nodeId) return n;
        const currentChildren = getNodeChildDiagrams(n);
        const filtered = filename
          ? currentChildren.filter(c => c.filename !== filename)
          : [];
        const primary = filtered[0];
        return {
          ...n,
          childDiagrams: filtered,
          childDiagramFilename: primary ? primary.filename : undefined,
          childDiagramTitle: primary ? primary.title : undefined,
          childDiagramType: primary ? primary.diagramType : undefined,
        };
      });
      handleUpdateNodes(updatedNodes);
    },
    [currentPage, handleUpdateNodes]
  );

  // Atomically create a new empty child diagram, link it to the parent node, and navigate straight to it
  const handleCreateAndNavigateChildDiagram = useCallback(
    async (nodeId: string, filename: string, title: string, childType: DiagramType) => {
      if (isSwitchingDiagramRef.current) return;
      isSwitchingDiagramRef.current = true;

      try {
        const currentWs = workspaceService.getActiveWorkspace();
        const parentWsId = activeWorkspaceIdRef.current || currentWs.id;
        const parentFilename = activeDiagramFilenameRef.current || currentWs.activeDiagramFilename || 'root.json';
        const parentNode = currentPage.nodes.find(n => n.id === nodeId);

        const safeFilename = workspaceService.filenameExists(filename, parentWsId)
          ? workspaceService.getUniqueFilename(filename, parentWsId)
          : workspaceService.normalizeFilename(filename);

        // 1. Create a child reference on the parent node
        const newRef: ChildDiagramRef = {
          id: `child_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          filename: safeFilename,
          title: title || safeFilename,
          diagramType: childType,
          createdAt: new Date().toISOString(),
        };

        const updatedNodes = currentPage.nodes.map(n => {
          if (n.id !== nodeId) return n;
          const currentChildren = getNodeChildDiagrams(n);
          const existingIdx = currentChildren.findIndex(c => c.filename === safeFilename);
          const nextChildren = existingIdx >= 0
            ? currentChildren.map((c, i) => (i === existingIdx ? newRef : c))
            : [...currentChildren, newRef];
          return {
            ...n,
            childDiagrams: nextChildren,
            childDiagramFilename: safeFilename,
            childDiagramTitle: title,
            childDiagramType: childType,
          };
        });

        const updatedParentPages = document.pages.map(page =>
          page.id === currentPage.id ? { ...page, nodes: updatedNodes } : page
        );
        const updatedParentDoc: DiagramDocument = JSON.parse(
          JSON.stringify({
            ...document,
            pages: updatedParentPages,
          })
        );

        // 2. Persist the updated parent diagram explicitly to (parentWsId, parentFilename)
        workspaceService.saveCurrentDiagram(updatedParentDoc, parentFilename, parentWsId);
        workspaceService.updateLocalDiagramCache(parentFilename, updatedParentDoc, parentWsId);
        await workspaceService.saveCurrentDiagramToServer(updatedParentDoc, parentFilename, parentWsId);

        // 3. Push parent onto navigation history
        setNavigationHistory(prev => [
          ...prev,
          {
            filename: parentFilename,
            diagramName: updatedParentDoc.name || parentFilename,
            pageId: activePageId,
            nodeLabel: parentNode?.label || 'Parent Node',
          },
        ]);

        // 4. Create the new child diagram with an EMPTY canvas as requested
        const childDoc = workspaceService.createDiagram(
          safeFilename,
          title.trim(),
          undefined,
          childType,
          true // isEmpty: true -> clean empty canvas
        );

        // Save child diagram synchronously to server disk
        await workspaceService.saveCurrentDiagramToServer(childDoc, safeFilename, parentWsId);

        // 5. Activate the child diagram and update refs/state atomically
        activeWorkspaceIdRef.current = parentWsId;
        activeDiagramFilenameRef.current = safeFilename;
        documentRef.current = childDoc;
        saveStatusRef.current = 'idle';
        workspaceService.setActiveDiagram(safeFilename);
        setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: safeFilename });
        setDocument(childDoc);
        offlineSyncService.cacheDocument(childDoc);
        setSaveStatus('idle');
        if (childDoc.pages && childDoc.pages.length > 0) {
          setActivePageId(childDoc.activePageId || childDoc.pages[0].id);
        }
        setSelectedCategory(childType);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setChildModalNode(null);

        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Created and navigated to child diagram '${safeFilename}' (${childType.toUpperCase()})`
        );
      } finally {
        isSwitchingDiagramRef.current = false;
      }
    },
    [currentPage, document, activePageId]
  );

  // Navigate into a child diagram JSON file (pushing current parent to history stack)
  const handleNavigateToChildDiagram = useCallback(
    async (filename: string, nodeLabel?: string) => {
      if (isSwitchingDiagramRef.current) return;
      isSwitchingDiagramRef.current = true;

      try {
        const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
        const outgoingFilename = activeDiagramFilenameRef.current || 'root.json';
        const outgoingDoc = JSON.parse(JSON.stringify(documentRef.current));

        // Only persist outgoing diagram if it has unsaved changes
        if (saveStatusRef.current === 'unsaved') {
          workspaceService.saveCurrentDiagram(outgoingDoc, outgoingFilename, wsId);
          workspaceService.updateLocalDiagramCache(outgoingFilename, outgoingDoc, wsId);
          await workspaceService.saveCurrentDiagramToServer(outgoingDoc, outgoingFilename, wsId);
        }

        // Load child diagram before mutating navigation history or active refs
        const childDoc = await workspaceService.loadAndSetActiveDiagram(filename, wsId);
        const freshChildDoc: DiagramDocument = JSON.parse(JSON.stringify(childDoc));
        const resolvedFilename = workspaceService.getActiveWorkspace().activeDiagramFilename || filename;

        setNavigationHistory(prev => [
          ...prev,
          {
            filename: outgoingFilename,
            diagramName: outgoingDoc.name || outgoingFilename,
            pageId: activePageId,
            nodeLabel: nodeLabel || selectedNode?.label,
          },
        ]);

        activeWorkspaceIdRef.current = wsId;
        activeDiagramFilenameRef.current = resolvedFilename;
        documentRef.current = freshChildDoc;
        saveStatusRef.current = 'idle';
        setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: resolvedFilename });
        setDocument(freshChildDoc);
        offlineSyncService.cacheDocument(freshChildDoc);
        setSaveStatus('idle');
        if (freshChildDoc.pages && freshChildDoc.pages.length > 0) {
          setActivePageId(freshChildDoc.activePageId || freshChildDoc.pages[0].id);
        }
        if (freshChildDoc.pages?.[0]?.diagramType) {
          setSelectedCategory(freshChildDoc.pages[0].diagramType);
        }
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        collaborationService.addActivity(
          'You',
          '#8b5cf6',
          `Navigated into child diagram '${resolvedFilename}'`
        );
      } catch (err: any) {
        console.error('[App] Failed to navigate to child diagram:', err);
        setImageNotice({
          type: 'error',
          message: err?.message || `Could not open child diagram "${filename}".`,
        });
      } finally {
        isSwitchingDiagramRef.current = false;
      }
    },
    [activePageId, selectedNode]
  );

  // Return to the parent diagram in the breadcrumb history
  const handleNavigateBackParent = useCallback(async () => {
    if (navigationHistory.length === 0 || isSwitchingDiagramRef.current) return;
    isSwitchingDiagramRef.current = true;

    try {
      const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
      const childFilename = activeDiagramFilenameRef.current || 'root.json';
      const childDocToSave = JSON.parse(JSON.stringify(documentRef.current));

      // Only persist outgoing child diagram if it has unsaved edits
      if (saveStatusRef.current === 'unsaved') {
        workspaceService.saveCurrentDiagram(childDocToSave, childFilename, wsId);
        workspaceService.updateLocalDiagramCache(childFilename, childDocToSave, wsId);
        await workspaceService.saveCurrentDiagramToServer(childDocToSave, childFilename, wsId);
      }

      const prevHistory = [...navigationHistory];
      const parentEntry = prevHistory.pop()!;

      const parentDoc = await workspaceService.loadAndSetActiveDiagram(parentEntry.filename, wsId);
      const freshParentDoc: DiagramDocument = JSON.parse(JSON.stringify(parentDoc));
      const resolvedFilename = workspaceService.getActiveWorkspace().activeDiagramFilename || parentEntry.filename;

      setNavigationHistory(prevHistory);
      activeWorkspaceIdRef.current = wsId;
      activeDiagramFilenameRef.current = resolvedFilename;
      documentRef.current = freshParentDoc;
      saveStatusRef.current = 'idle';
      setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: resolvedFilename });
      setDocument(freshParentDoc);
      offlineSyncService.cacheDocument(freshParentDoc);
      setSaveStatus('idle'); // Crucial: Reset to idle so unprompted save doesn't trigger!

      if (parentEntry.pageId && freshParentDoc.pages?.some((p: DiagramPage) => p.id === parentEntry.pageId)) {
        setActivePageId(parentEntry.pageId);
      } else if (freshParentDoc.pages && freshParentDoc.pages.length > 0) {
        setActivePageId(freshParentDoc.activePageId || freshParentDoc.pages[0].id);
      }
      if (freshParentDoc.pages?.[0]?.diagramType) {
        setSelectedCategory(freshParentDoc.pages[0].diagramType);
      }
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      collaborationService.addActivity(
        'You',
        '#3b82f6',
        `Returned to parent diagram '${resolvedFilename}'`
      );
    } catch (err: any) {
      console.error('[App] Failed to return to parent diagram:', err);
      setImageNotice({
        type: 'error',
        message: err?.message || 'Could not return to parent diagram.',
      });
    } finally {
      isSwitchingDiagramRef.current = false;
    }
  }, [navigationHistory]);

  // Switch directly to any diagram in the workspace
  const handleSwitchDiagram = useCallback(
    async (filename: string) => {
      if (isSwitchingDiagramRef.current) return;
      const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
      const currentFilename = activeDiagramFilenameRef.current || 'root.json';
      if (filename.toLowerCase() === currentFilename.toLowerCase()) return;

      isSwitchingDiagramRef.current = true;
      try {
        // Only persist current document if it has unsaved changes
        if (saveStatusRef.current === 'unsaved') {
          const currentDoc = JSON.parse(JSON.stringify(documentRef.current));
          workspaceService.saveCurrentDiagram(currentDoc, currentFilename, wsId);
          workspaceService.updateLocalDiagramCache(currentFilename, currentDoc, wsId);
          await workspaceService.saveCurrentDiagramToServer(currentDoc, currentFilename, wsId);
        }

        const targetDoc = await workspaceService.loadAndSetActiveDiagram(filename, wsId);
        const freshTargetDoc: DiagramDocument = JSON.parse(JSON.stringify(targetDoc));
        const resolvedFilename = workspaceService.getActiveWorkspace().activeDiagramFilename || filename;

        activeWorkspaceIdRef.current = wsId;
        activeDiagramFilenameRef.current = resolvedFilename;
        documentRef.current = freshTargetDoc;
        saveStatusRef.current = 'idle';
        setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: resolvedFilename });
        setDocument(freshTargetDoc);
        offlineSyncService.cacheDocument(freshTargetDoc);
        setSaveStatus('idle');
        if (freshTargetDoc.pages && freshTargetDoc.pages.length > 0) {
          setActivePageId(freshTargetDoc.activePageId || freshTargetDoc.pages[0].id);
        }
        if (freshTargetDoc.pages?.[0]?.diagramType) {
          setSelectedCategory(freshTargetDoc.pages[0].diagramType);
        }
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
      } catch (err: any) {
        console.error('[App] Failed to switch diagram:', err);
        setImageNotice({
          type: 'error',
          message: err?.message || `Could not open diagram "${filename}".`,
        });
      } finally {
        isSwitchingDiagramRef.current = false;
      }
    },
    []
  );

  // Delete a child/non-root diagram file from the active workspace
  const handleDeleteDiagramFile = useCallback(
    async (filename: string) => {
      if (userRole === 'viewer' || filename.toLowerCase() === 'root.json' || isSwitchingDiagramRef.current) return;
      const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
      const currentFilename = activeDiagramFilenameRef.current || 'root.json';

      const deleted = workspaceService.deleteDiagram(filename);
      if (!deleted) return;

      setNavigationHistory(prev => prev.filter(item => item.filename !== filename));

      const updatedWs = workspaceService.getActiveWorkspace();
      if (currentFilename.toLowerCase() === filename.toLowerCase()) {
        const fallbackFilename = updatedWs.activeDiagramFilename || 'root.json';
        isSwitchingDiagramRef.current = true;
        try {
          const targetDoc = await workspaceService.loadAndSetActiveDiagram(fallbackFilename, wsId);
          const freshTargetDoc: DiagramDocument = JSON.parse(JSON.stringify(targetDoc));
          const resolvedFilename = workspaceService.getActiveWorkspace().activeDiagramFilename || fallbackFilename;

          activeWorkspaceIdRef.current = wsId;
          activeDiagramFilenameRef.current = resolvedFilename;
          documentRef.current = freshTargetDoc;
          saveStatusRef.current = 'idle';
          setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: resolvedFilename });
          setDocument(freshTargetDoc);
          offlineSyncService.cacheDocument(freshTargetDoc);
          setSaveStatus('idle');
          if (freshTargetDoc.pages && freshTargetDoc.pages.length > 0) {
            setActivePageId(freshTargetDoc.activePageId || freshTargetDoc.pages[0].id);
          }
          if (freshTargetDoc.pages?.[0]?.diagramType) {
            setSelectedCategory(freshTargetDoc.pages[0].diagramType);
          }
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        } catch (err: any) {
          console.error('[App] Failed to switch after deleting diagram:', err);
          setActiveWs({ ...updatedWs });
        } finally {
          isSwitchingDiagramRef.current = false;
        }
      } else {
        setActiveWs({ ...updatedWs });
        // Remove any lingering child diagram links pointing to the deleted file in the current document
        const hasLink = documentRef.current.pages.some(page =>
          page.nodes.some(
            n =>
              n.childDiagramFilename === filename ||
              (n.childDiagrams || []).some(c => c.filename === filename)
          )
        );
        if (hasLink) {
          const cleanedPages = documentRef.current.pages.map(page => ({
            ...page,
            nodes: page.nodes.map(n => {
              const currentChildren = getNodeChildDiagrams(n);
              if (
                n.childDiagramFilename !== filename &&
                !currentChildren.some(c => c.filename === filename)
              ) {
                return n;
              }
              const remainingChildren = currentChildren.filter(c => c.filename !== filename);
              const primary = remainingChildren[0];
              return {
                ...n,
                childDiagrams: remainingChildren,
                childDiagramFilename: primary ? primary.filename : undefined,
                childDiagramTitle: primary ? primary.title : undefined,
                childDiagramType: primary ? primary.diagramType : undefined,
              };
            }),
          }));
          persistDocument({
            ...documentRef.current,
            pages: cleanedPages,
          });
        }
      }

      collaborationService.addActivity(
        'You',
        '#f43f5e',
        `Deleted diagram file "${filename}"`
      );
      setImageNotice({
        type: 'success',
        message: `Deleted diagram "${filename}" from "${updatedWs.name}".`,
      });
    },
    [userRole, persistDocument]
  );

  const handleLoadWorkspaceDiagram = useCallback(
    (doc: DiagramDocument, filename?: string, workspaceId?: string) => {
      // Flush any unsaved edits from the outgoing diagram to its own workspace/file BEFORE switching refs
      const outgoingWsId = activeWorkspaceIdRef.current;
      const outgoingFilename = activeDiagramFilenameRef.current;
      const targetWs = workspaceId
        ? workspaceService.setActiveWorkspace(workspaceId)
        : workspaceService.getActiveWorkspace();
      const targetFilename = filename || targetWs.activeDiagramFilename || 'root.json';

      if (
        saveStatusRef.current === 'unsaved' &&
        outgoingWsId &&
        outgoingFilename &&
        (outgoingWsId !== targetWs.id || outgoingFilename.toLowerCase() !== targetFilename.toLowerCase())
      ) {
        const outgoingDoc = JSON.parse(JSON.stringify(documentRef.current));
        workspaceService.saveCurrentDiagram(outgoingDoc, outgoingFilename, outgoingWsId);
        workspaceService.updateLocalDiagramCache(outgoingFilename, outgoingDoc, outgoingWsId);
        workspaceService.saveCurrentDiagramToServer(outgoingDoc, outgoingFilename, outgoingWsId).catch(() => {});
      }

      const freshDoc: DiagramDocument = JSON.parse(JSON.stringify(doc));
      workspaceService.updateLocalDiagramCache(targetFilename, freshDoc, targetWs.id);
      workspaceService.setActiveDiagram(targetFilename);

      activeWorkspaceIdRef.current = targetWs.id;
      activeDiagramFilenameRef.current = targetFilename;
      documentRef.current = freshDoc;
      saveStatusRef.current = 'idle';

      setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: targetFilename });
      setDocument(freshDoc);
      offlineSyncService.cacheDocument(freshDoc);
      setNavigationHistory([]);
      setSaveStatus('idle');
      if (freshDoc.pages && freshDoc.pages.length > 0) {
        setActivePageId(freshDoc.activePageId || freshDoc.pages[0].id);
        if (freshDoc.pages[0].diagramType) {
          setSelectedCategory(freshDoc.pages[0].diagramType);
        }
      }
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    },
    []
  );

  const handleUpdateSettings = useCallback((newSettings: StudioSettings) => {
    setSettings(newSettings);
    try {
      localStorage.setItem('omnimind_settings_v1', JSON.stringify(newSettings));
    } catch (e) {
      console.error('Failed to save settings to localStorage:', e);
    }
    // Also persist to server user profile (git-protected outside repository)
    workspaceService.savePersistentSettings({
      theme: newSettings.theme,
      gridStyle: newSettings.gridStyle,
      gridSize: newSettings.gridSize,
      snapToGrid: newSettings.snapToGrid,
      showHoverTooltips: newSettings.showHoverTooltips,
      showCollaborators: newSettings.showCollaborators,
      autoSaveInterval: newSettings.autoSaveInterval,
      defaultConnectorType: newSettings.defaultConnectorType,
      rootDir: newSettings.rootDir,
    }).catch(err => {
      console.warn('Could not persist settings to server:', err);
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    const themeKeys: AppTheme[] = [
      'dark',
      'light',
      'pastel-mint',
      'pastel-rose',
      'pastel-lavender',
      'pastel-peach',
      'pastel-sky',
      'parchment',
      'nord',
      'cyberpunk',
      'monochrome',
    ];
    const nextIdx = (themeKeys.indexOf(settings.theme) + 1) % themeKeys.length;
    handleUpdateSettings({ ...settings, theme: themeKeys[nextIdx] });
  }, [settings, handleUpdateSettings]);

  // Global Ctrl+S (Save) and Ctrl+P (Print/PDF) keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleManualSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setIsPrintModalOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleManualSave]);

  return (
    <div
      className={`w-screen h-screen flex flex-col overflow-hidden transition-colors duration-200 ${
        currentThemeDef.isDark ? 'dark' : ''
      }`}
      style={{ backgroundColor: currentThemeDef.canvasBg }}
    >
      {/* Top Application Header with Breadcrumbs, RBAC & Status */}
      <AppHeader
        document={document}
        currentPage={currentPage}
        collaborators={collaborators}
        userRole={userRole}
        isOnline={isOnline}
        queuedCount={syncQueue.length}
        theme={settings.theme}
        saveStatus={saveStatus}
        activeWorkspaceName={activeWs.name}
        activeDiagramFilename={activeWs.activeDiagramFilename}
        navigationHistory={navigationHistory}
        onNavigateBack={handleNavigateBackParent}
        onOpenWorkspaceModal={() => setIsWorkspaceModalOpen(true)}
        onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
        onManualSave={() => handleManualSave()}
        onSelectPage={pageId => {
          const target = document.pages.find(p => p.id === pageId);
          requestNavigation(() => {
            setActivePageId(pageId);
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }, target?.title);
        }}
        onOpenNewPageModal={() => setIsNewPageModalOpen(true)}
        onDeletePage={handleDeletePage}
        onOpenGallery={() => setIsGalleryOpen(true)}
        onOpenGitHubModal={() => setIsGitHubModalOpen(true)}
        onOpenVersionsModal={() => setIsVersionsModalOpen(true)}
        onOpenSnapshotCompareModal={() => setIsSnapshotCompareOpen(true)}
        workspaceSnapshotCount={workspaceSnapshots.length}
        onOpenRestApiModal={() => setIsRestApiModalOpen(true)}
        onOpenOfflineModal={() => setIsOfflineModalOpen(true)}
        onOpenPrintModal={() => setIsPrintModalOpen(true)}
        onOpenImportSqlModal={() => setIsImportSqlModalOpen(true)}
        onOpenGenerateDdlModal={() => setIsGenerateDdlModalOpen(true)}
        onOpenImportLegacyJsonModal={() => setIsImportLegacyJsonModalOpen(true)}
        onOpenGenerateMindmapModal={() => setIsGenerateMindmapModalOpen(true)}
        onOpenGenerateFlowchartModal={() => setIsGenerateFlowchartModalOpen(true)}
        onOpenGenerateC4Modal={() => setIsGenerateC4ModalOpen(true)}
        onInsertFishboneTemplate={handleInsertFishboneTemplate}
        onChangeRole={setUserRole}
        onToggleTheme={handleToggleTheme}
        onSwitchDiagram={handleSwitchDiagram}
        onDeleteDiagramFile={handleDeleteDiagramFile}
        aggregationGroups={aggregationResult.groups}
        selectedAggregationFields={activeSelectedAggregationFields}
        isAggregationsOpen={isAggregationsOpen}
        onToggleAggregations={handleToggleAggregationsPanel}
        onToggleAggregationField={handleToggleAggregationField}
        onSelectAllAggregationType={handleSelectAllAggregationType}
        onClearAggregationFields={handleClearAggregationFields}
        showValuesOnCanvas={showAggregationBadges}
        onToggleShowValuesOnCanvas={() => setShowAggregationBadges(prev => !prev)}
        onRecalculateAggregations={handleRecalculateAggregations}
        isRecalculatingAggregations={isRecalculatingAggregations}
        hasEvaluatedAggregations={hasEvaluatedAggregations}
        onLoadDiagram={handleLoadWorkspaceDiagram}
        onShowNotice={setImageNotice}
      />

      {/* Main Studio Body: Sidebar + Canvas + Inspector */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Sidebar: Shape & Tool Palette */}
        <ShapePaletteSidebar
          currentDiagramType={currentPage.diagramType}
          userRole={userRole}
          selectedCategory={selectedCategory}
          theme={settings.theme}
          activeDiagramFilename={activeWs.activeDiagramFilename || 'root.json'}
          navigationHistory={navigationHistory}
          onNavigateBack={handleNavigateBackParent}
          onSwitchDiagram={handleSwitchDiagram}
          onSelectCategory={cat => {
            setSelectedCategory(cat);
          }}
          onSelectTemplate={templateId => {
            handleDropNewShape(templateId, 240, 200);
          }}
          onOpenGallery={() => setIsGalleryOpen(true)}
          onOpenImportSqlModal={() => setIsImportSqlModalOpen(true)}
          onOpenGenerateDdlModal={() => setIsGenerateDdlModalOpen(true)}
          onLoadDiagram={handleLoadWorkspaceDiagram}
          onAddImageFile={file => handleAddImageFile(file)}
          onAddExistingImage={handleAddExistingImage}
        />

        {/* Center: Dedicated Monday.com Gantt Board OR Infinite Interactive Diagram Canvas */}
        {currentPage.diagramType === 'gantt-monday' ? (
          <MondayGanttBoard
            page={currentPage}
            userRole={userRole}
            theme={settings.theme}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onSelectNode={nodeId => {
              setSelectedNodeIds(nodeId ? [nodeId] : []);
              if (nodeId) setSelectedEdgeId(null);
            }}
            onSelectEdge={edgeId => {
              setSelectedEdgeId(edgeId);
              if (edgeId) setSelectedNodeIds([]);
            }}
            onUpdatePageNodesAndEdges={handleUpdatePageNodesAndEdges}
            onInspectNode={nodeId => {
              setSelectedNodeIds([nodeId]);
              setSelectedEdgeId(null);
              setIsInspectorOpen(true);
            }}
            onOpenChildDiagramModal={handleOpenChildDiagramModal}
            onNavigateChildDiagram={handleNavigateToChildDiagram}
          />
        ) : (
        <DiagramCanvas
          pageId={currentPage.id}
          activeDiagramFilename={activeWs.activeDiagramFilename || 'root.json'}
          nodes={currentPage.nodes}
          edges={currentPage.edges}
          collaborators={collaborators}
          selectedNodeId={selectedNodeId}
          selectedNodeIds={selectedNodeIds}
          selectedEdgeId={selectedEdgeId}
          userRole={userRole}
          theme={settings.theme}
          diagramType={currentPage.diagramType}
          settings={settings}
          showAggregationBadges={showAggregationBadges}
          onSelectNode={(nodeId, isMultiSelect) => {
            if (nodeId === null) {
              setSelectedNodeIds([]);
              return;
            }
            if (isMultiSelect) {
              setSelectedNodeIds(prev =>
                prev.includes(nodeId) ? prev.filter(id => id !== nodeId) : [...prev, nodeId]
              );
            } else {
              setSelectedNodeIds([nodeId]);
            }
            setSelectedEdgeId(null);
            setIsInspectorOpen(true);
          }}
          onSelectMultipleNodes={nodeIds => {
            setSelectedNodeIds(nodeIds);
            if (nodeIds.length > 0) {
              setSelectedEdgeId(null);
              setIsInspectorOpen(true);
            }
          }}
          onSelectEdge={edgeId => {
            setSelectedEdgeId(edgeId);
            if (edgeId) {
              setSelectedNodeIds([]);
              setIsInspectorOpen(true);
            }
          }}
          onUpdateNodes={handleUpdateNodes}
          onAddEdge={handleAddEdge}
          onUpdateEdge={handleUpdateEdge}
          onDeleteSelected={handleDeleteSelected}
          onDrillDown={handleDrillDown}
          onOpenDoc={node => {
            setSelectedNodeIds([node.id]);
            setIsInspectorOpen(true);
          }}
          onDropNewShape={handleDropNewShape}
          onOpenNewPageModal={() => setIsNewPageModalOpen(true)}
          canDeleteCurrentPage={document.pages.length > 1 && userRole !== 'viewer'}
          currentPageTitle={currentPage.title}
          onDeleteCurrentPage={() => handleDeletePage(currentPage.id)}
          onDeleteEdge={handleDeleteEdge}
          onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
          onOpenChildDiagramModal={handleOpenChildDiagramModal}
          onNavigateChildDiagram={handleNavigateToChildDiagram}
          onOpenImportSqlModal={() => setIsImportSqlModalOpen(true)}
          onOpenGenerateDdlModal={() => setIsGenerateDdlModalOpen(true)}
          onOpenGenerateMindmapModal={() => setIsGenerateMindmapModalOpen(true)}
          onOpenGenerateFlowchartModal={() => setIsGenerateFlowchartModalOpen(true)}
          onOpenGenerateC4Modal={() => setIsGenerateC4ModalOpen(true)}
          onOpenImageLightbox={handleOpenImageLightbox}
          onUpdateNodeLabel={(nodeId, label) => {
            const targetNode = currentPage.nodes.find(n => n.id === nodeId);
            if (targetNode) {
              handleUpdateSingleNode({ ...targetNode, label });
            }
          }}
          onUpdateNodeDescription={(nodeId, description) => {
            const targetNode = currentPage.nodes.find(n => n.id === nodeId);
            if (targetNode) {
              const currentDocs = targetNode.documentation || {
                description: '',
                tags: [],
                status: 'draft' as const,
              };
              const nextData =
                targetNode.data?.description !== undefined
                  ? { ...targetNode.data, description }
                  : targetNode.data;
              handleUpdateSingleNode({
                ...targetNode,
                ...(nextData !== targetNode.data ? { data: nextData } : {}),
                documentation: {
                  ...currentDocs,
                  description,
                  lastEditedAt: new Date().toISOString(),
                },
              });
            }
          }}
          onUpdateNodeContent={(nodeId, updates) => {
            const latestDoc = documentRef.current;
            const latestPage = latestDoc.pages.find(p => p.id === activePageId) || latestDoc.pages[0];
            const targetNode = latestPage?.nodes.find(n => n.id === nodeId);
            if (targetNode) {
              const nextData = { ...(targetNode.data || {}), ...(updates.data || {}) };
              if (updates.description !== undefined) {
                if (nextData.description !== undefined) nextData.description = updates.description;
                if (nextData.notes !== undefined) nextData.notes = updates.description;
              }
              const currentDocs = targetNode.documentation || {
                description: '',
                tags: [],
                status: 'draft' as const,
              };
              const updatedNode: DiagramNode = {
                ...targetNode,
                ...(updates.label !== undefined ? { label: updates.label } : {}),
                style: {
                  ...targetNode.style,
                  ...(updates.style || {}),
                },
                data: nextData,
                documentation: {
                  ...currentDocs,
                  ...(updates.description !== undefined ? { description: updates.description } : {}),
                  lastEditedAt: new Date().toISOString(),
                },
              };
              const nextPages = latestDoc.pages.map(p =>
                p.id === latestPage.id
                  ? { ...p, nodes: p.nodes.map(n => (n.id === nodeId ? updatedNode : n)) }
                  : p
              );
              persistDocument({ ...latestDoc, pages: nextPages });
            }
          }}
          onAttachImageFile={(file, targetNodeId, dropCoords) =>
            handleAddImageFile(file, {
              targetNodeId,
              forceNewNode: !targetNodeId,
              canvasX: dropCoords?.x,
              canvasY: dropCoords?.y,
            })
          }
          onDropExistingImage={(img, canvasX, canvasY) =>
            handleAddExistingImage(img, { canvasX, canvasY, forceNewNode: true })
          }
        />
        )}

        {/* Right Sidebar: Inspector, Documentation, Comments & Groups (Only displayed when a node or connector is selected) */}
        {isInspectorOpen && (selectedNodes.length > 0 || selectedEdgeId) && (
          <NodeInspector
            selectedNode={selectedNode}
            selectedNodes={selectedNodes}
            selectedEdge={currentPage.edges.find(e => e.id === selectedEdgeId) || null}
            currentPage={currentPage}
            allPages={document.pages}
            userRole={userRole}
            theme={settings.theme}
            onUpdateNode={handleUpdateSingleNode}
            onUpdateNodes={handleUpdateNodes}
            onUpdateEdge={handleUpdateEdge}
            onDeleteNode={handleDeleteNode}
            onDeleteNodes={handleDeleteNodes}
            onDeleteEdge={handleDeleteEdge}
            onClose={() => setIsInspectorOpen(false)}
            onDrillDown={handleDrillDown}
            onOpenChildDiagramModal={handleOpenChildDiagramModal}
            onNavigateChildDiagram={handleNavigateToChildDiagram}
            onUnlinkChildDiagram={handleUnlinkChildDiagram}
            onOpenImageLightbox={handleOpenImageLightbox}
          />
        )}

        {/* Right Sidebar: Aggregations Breakdown & 3D Chart Down Right Side (Change 2) */}
        {isAggregationsOpen && (
          <ErrorBoundary fallbackTitle="Aggregations Panel Error">
            <AggregationsPanel
              isOpen={isAggregationsOpen}
              onClose={() => setIsAggregationsOpen(false)}
              groups={aggregationResult.groups}
              selectedFieldNames={activeSelectedAggregationFields}
              onToggleFieldName={handleToggleAggregationField}
              onSelectAllOfType={handleSelectAllAggregationType}
              onClearFieldNames={handleClearAggregationFields}
              totalSearchedPages={aggregationResult.totalSearchedPages}
              totalItemsFound={aggregationResult.totalItemsFound}
              onRecalculate={handleRecalculateAggregations}
              isRecalculating={isRecalculatingAggregations}
              hasEvaluated={hasEvaluatedAggregations}
              lastRecalculatedAt={lastAggregationRecalcAt}
              theme={settings.theme}
              showValuesOnCanvas={showAggregationBadges}
              onToggleShowValuesOnCanvas={() => setShowAggregationBadges(prev => !prev)}
              onFocusNode={(nodeId, item?: AggregatedItem) => {
                const currentFn = (activeDiagramFilenameRef.current || activeWs.activeDiagramFilename || 'root.json').toLowerCase();
                const targetFn = item?.diagramFilename;

                if (targetFn && targetFn.toLowerCase() !== currentFn) {
                  const targetPageId = item?.pageId;
                  const switchAndFocus = async () => {
                    if (isSwitchingDiagramRef.current) return;
                    isSwitchingDiagramRef.current = true;
                    try {
                      const wsId = activeWorkspaceIdRef.current || workspaceService.getActiveWorkspace().id;
                      const outgoingFn = activeDiagramFilenameRef.current || 'root.json';
                      const outgoingDoc = JSON.parse(JSON.stringify(documentRef.current));

                      if (saveStatusRef.current === 'unsaved') {
                        workspaceService.saveCurrentDiagram(outgoingDoc, outgoingFn, wsId);
                        workspaceService.updateLocalDiagramCache(outgoingFn, outgoingDoc, wsId);
                        await workspaceService.saveCurrentDiagramToServer(outgoingDoc, outgoingFn, wsId);
                      }

                      const targetDoc = await workspaceService.loadAndSetActiveDiagram(targetFn, wsId);
                      const freshTargetDoc: DiagramDocument = JSON.parse(JSON.stringify(targetDoc));
                      const resolvedFilename = workspaceService.getActiveWorkspace().activeDiagramFilename || targetFn;

                      setNavigationHistory(prev => [
                        ...prev,
                        {
                          filename: outgoingFn,
                          diagramName: outgoingDoc.name || outgoingFn,
                          pageId: activePageId,
                          nodeLabel: item?.nodeLabel || currentPage.title,
                        },
                      ]);

                      const resolvedPage =
                        (targetPageId && freshTargetDoc.pages?.find(p => p.id === targetPageId)) ||
                        freshTargetDoc.pages?.find(p => p.nodes.some(n => n.id === nodeId)) ||
                        freshTargetDoc.pages?.[0];

                      activeWorkspaceIdRef.current = wsId;
                      activeDiagramFilenameRef.current = resolvedFilename;
                      documentRef.current = freshTargetDoc;
                      saveStatusRef.current = 'idle';
                      setActiveWs({ ...workspaceService.getActiveWorkspace(), activeDiagramFilename: resolvedFilename });
                      setDocument(freshTargetDoc);
                      offlineSyncService.cacheDocument(freshTargetDoc);
                      setSaveStatus('idle');
                      if (resolvedPage) {
                        setActivePageId(resolvedPage.id);
                        if (resolvedPage.diagramType) {
                          setSelectedCategory(resolvedPage.diagramType);
                        }
                      }
                      setSelectedNodeIds([nodeId]);
                      setSelectedEdgeId(null);
                      setIsInspectorOpen(true);
                    } catch (err: any) {
                      console.error('[App] Failed to navigate to aggregated descendant node:', err);
                      setImageNotice({
                        type: 'error',
                        message: err?.message || `Could not open diagram "${targetFn}".`,
                      });
                    } finally {
                      isSwitchingDiagramRef.current = false;
                    }
                  };
                  requestNavigation(switchAndFocus, item?.diagramTitle || targetFn);
                  return;
                }

                // Same diagram file: check current page first, then specific item.pageId, then any page with nodeId
                const existsOnCurrent =
                  (!item?.pageId || item.pageId === currentPage.id) &&
                  currentPage.nodes.some(n => n.id === nodeId);
                if (existsOnCurrent) {
                  setSelectedNodeIds([nodeId]);
                  setSelectedEdgeId(null);
                  setIsInspectorOpen(true);
                } else {
                  const targetPage =
                    (item?.pageId && document.pages.find(p => p.id === item.pageId)) ||
                    document.pages.find(p => p.nodes.some(n => n.id === nodeId));
                  if (targetPage) {
                    setActivePageId(targetPage.id);
                    setSelectedNodeIds([nodeId]);
                    setSelectedEdgeId(null);
                    setIsInspectorOpen(true);
                  }
                }
              }}
            />
          </ErrorBoundary>
        )}
      </div>

      {/* Modals */}
      <DiagramTypesGalleryModal
        isOpen={isGalleryOpen}
        onClose={() => setIsGalleryOpen(false)}
        currentType={currentPage.diagramType}
        theme={settings.theme}
        onSelectDiagramType={type => setSelectedCategory(type)}
        onCreateNewPageOfType={(type, name) => {
          handleCreatePage(name, type);
          setSelectedCategory(type);
        }}
        onFilterToolbox={type => setSelectedCategory(type)}
      />

      <GitHubPublishModal
        isOpen={isGitHubModalOpen}
        onClose={() => setIsGitHubModalOpen(false)}
        document={document}
        currentPage={currentPage}
      />

      <VersionHistoryModal
        isOpen={isVersionsModalOpen}
        onClose={() => setIsVersionsModalOpen(false)}
        snapshots={workspaceSnapshots}
        legacyVersions={document.versions}
        workspaceName={activeWs.name}
        diagramCount={Object.keys(activeWs.diagrams || {}).length}
        userRole={userRole}
        theme={settings.theme}
        isLoadingSnapshots={isLoadingSnapshots}
        onCreateSnapshot={handleCreateWorkspaceSnapshot}
        onRestoreSnapshot={handleRestoreWorkspaceSnapshot}
        onDeleteSnapshot={handleDeleteWorkspaceSnapshot}
        onRestoreLegacyVersion={handleRestoreVersion}
        onOpenCompareModal={() => setIsSnapshotCompareOpen(true)}
      />

      <SnapshotComparisonModal
        isOpen={isSnapshotCompareOpen}
        onClose={() => setIsSnapshotCompareOpen(false)}
        snapshots={workspaceSnapshots}
        workspaceId={activeWs.id || 'workspace1'}
        workspaceName={activeWs.name}
        activeDocument={document}
        activeDiagramFilename={activeWs.activeDiagramFilename || 'root.json'}
        activePageId={currentPage?.id}
        activePageTitle={currentPage?.title}
        theme={settings.theme}
        onOpenSnapshotsModal={() => setIsVersionsModalOpen(true)}
        onCreateSnapshot={handleCreateWorkspaceSnapshot}
        userRole={userRole}
        diagramCount={Object.keys(activeWs.diagrams || {}).length}
      />

      <RestApiModal
        isOpen={isRestApiModalOpen}
        onClose={() => setIsRestApiModalOpen(false)}
        document={document}
        onImportJson={imported => {
          persistDocument(imported);
          setActivePageId(imported.pages[0].id);
        }}
      />

      <OfflineSyncModal
        isOpen={isOfflineModalOpen}
        onClose={() => setIsOfflineModalOpen(false)}
        isOnline={isOnline}
        isSimulatedOffline={isSimulatedOffline}
        queue={syncQueue}
        onTriggerSync={async () => {
          await offlineSyncService.flushQueue();
        }}
        onToggleSimulatedOffline={() => {
          offlineSyncService.toggleSimulatedOffline();
        }}
      />

      <NewPageModal
        isOpen={isNewPageModalOpen}
        onClose={() => setIsNewPageModalOpen(false)}
        pages={document.pages}
        theme={settings.theme}
        onCreatePage={handleCreatePage}
      />

      <CreateChildDiagramModal
        isOpen={!!childModalNode}
        parentNode={childModalNode}
        parentDiagramType={currentPage.diagramType}
        theme={settings.theme}
        onClose={() => setChildModalNode(null)}
        onNavigateToChildDiagram={handleNavigateToChildDiagram}
        onLinkChildDiagram={handleLinkChildDiagram}
        onCreateAndNavigateChildDiagram={handleCreateAndNavigateChildDiagram}
      />

      <SaveSuccessModal
        isOpen={isSaveSuccessModalOpen}
        onClose={() => setIsSaveSuccessModalOpen(false)}
        fullPath={workspaceService.getFullPath()}
        windowsPath={workspaceService.getWindowsFullPath()}
        filename={activeWs.activeDiagramFilename || 'diagram1.json'}
        diagramName={document.name || 'Diagram'}
        workspaceName={activeWs.name}
        theme={settings.theme}
        document={document}
        onOpenWorkspaceModal={() => setIsWorkspaceModalOpen(true)}
      />

      <WorkspaceModal
        isOpen={isWorkspaceModalOpen}
        onClose={() => setIsWorkspaceModalOpen(false)}
        onLoadDiagram={handleLoadWorkspaceDiagram}
        onDeleteDiagramFile={handleDeleteDiagramFile}
        userRole={userRole}
        theme={settings.theme}
        onShowNotice={setImageNotice}
        activeDocument={document}
        activeDiagramFilename={activeWs.activeDiagramFilename}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        document={document}
        activeWorkspacePath={workspaceService.getActiveWorkspacePath()}
        onManualSave={() => handleManualSave()}
        onOpenWorkspaceModal={() => setIsWorkspaceModalOpen(true)}
      />

      <ImportSqlModal
        isOpen={isImportSqlModalOpen}
        onClose={() => setIsImportSqlModalOpen(false)}
        currentPageName={currentPage.title}
        existingNodes={currentPage.nodes}
        existingEdges={currentPage.edges}
        theme={settings.theme}
        onImportErd={handleImportErd}
      />

      <GenerateDdlModal
        isOpen={isGenerateDdlModalOpen}
        onClose={() => setIsGenerateDdlModalOpen(false)}
        currentPage={currentPage}
        allPages={document.pages}
        theme={settings.theme}
      />

      <ImportLegacyJsonModal
        isOpen={isImportLegacyJsonModalOpen}
        onClose={() => setIsImportLegacyJsonModalOpen(false)}
        currentPageName={currentPage.title}
        currentPageNodeCount={currentPage.nodes.length}
        activeDiagramFilename={activeWs.activeDiagramFilename || 'root.json'}
        theme={settings.theme}
        onImportLegacyPage={handleImportLegacyJson}
      />

      <GenerateMindmapModal
        isOpen={isGenerateMindmapModalOpen}
        onClose={() => setIsGenerateMindmapModalOpen(false)}
        currentPageName={currentPage.title}
        workspaceId={activeWs.id || 'workspace1'}
        theme={settings.theme}
        existingNodes={currentPage.nodes}
        existingEdges={currentPage.edges}
        onMindmapGenerated={(
          title: string,
          description: string,
          genNodes: DiagramNode[],
          genEdges: DiagramEdge[],
          isExtended?: boolean,
          addedNodeIds?: string[],
          createdFiles?: GeneratedExampleFile[]
        ) => {
          const updatedPages = document.pages.map(page => {
            if (page.id !== activePageId) return page;
            return {
              ...page,
              title: (!isExtended && (page.title === 'Mind Map' || page.title.startsWith('Page ') || page.title === 'Untitled Diagram')) ? title : page.title,
              nodes: genNodes,
              edges: genEdges,
            };
          });

          const updatedDoc: DiagramDocument = {
            ...document,
            pages: updatedPages,
            updatedAt: new Date().toISOString(),
          };

          persistDocument(updatedDoc);
          setSaveStatus('unsaved');

          const fileList = Array.isArray(createdFiles) ? createdFiles : [];
          const fileSuffix =
            fileList.length > 0
              ? ` and ${fileList.length} example file${fileList.length === 1 ? '' : 's'} (${fileList.map(f => f.filename).join(', ')})`
              : '';

          if (isExtended && addedNodeIds && addedNodeIds.length > 0) {
            setSelectedNodeIds(addedNodeIds);
            setImageNotice({
              type: 'success',
              message: `Added ${addedNodeIds.length} new node(s) connected to your mind map${fileSuffix}!`,
            });
          } else {
            setSelectedNodeIds(genNodes.map(n => n.id));
            setImageNotice({
              type: 'success',
              message: `Generated new mind map with ${genNodes.length} nodes${fileSuffix}!`,
            });
          }
        }}
      />

      <GenerateFlowchartModal
        isOpen={isGenerateFlowchartModalOpen}
        onClose={() => setIsGenerateFlowchartModalOpen(false)}
        currentPageName={currentPage.title}
        theme={settings.theme}
        existingNodes={currentPage.nodes}
        existingEdges={currentPage.edges}
        onFlowchartGenerated={(title: string, _description: string, genNodes: DiagramNode[], genEdges: DiagramEdge[], isExtended?: boolean, addedNodeIds?: string[]) => {
          const updatedPages = document.pages.map(page => {
            if (page.id !== activePageId) return page;
            const isDefaultTitle =
              page.title === 'Flowchart' ||
              page.title === 'Business Process Flowchart' ||
              page.title.startsWith('Page ') ||
              page.title === 'Untitled Diagram';
            return {
              ...page,
              title: !isExtended && isDefaultTitle ? title : page.title,
              nodes: genNodes,
              edges: genEdges,
            };
          });

          const updatedDoc: DiagramDocument = {
            ...document,
            pages: updatedPages,
            updatedAt: new Date().toISOString(),
          };

          persistDocument(updatedDoc);
          setSaveStatus('unsaved');

          if (isExtended && addedNodeIds && addedNodeIds.length > 0) {
            setSelectedNodeIds(addedNodeIds);
            setImageNotice({
              type: 'success',
              message: `Added ${addedNodeIds.length} new flowchart step(s) with Gemini AI!`,
            });
          } else {
            setSelectedNodeIds(genNodes.map(n => n.id));
            setImageNotice({
              type: 'success',
              message: `Generated flowchart with ${genNodes.length} symbol steps and ${genEdges.length} connectors!`,
            });
          }
        }}
      />

      <GenerateC4PythonModal
        isOpen={isGenerateC4ModalOpen}
        onClose={() => setIsGenerateC4ModalOpen(false)}
        theme={settings.theme}
        workspaceId={activeWs.id || 'workspace1'}
        currentPageName={currentPage.title}
        hasExistingNodes={currentPage.nodes.length > 0}
        savedPrompt={
          currentPage.nodes.find(n => typeof n.data?.c4Prompt === 'string' && n.data.c4Prompt.trim())?.data?.c4Prompt
        }
        savedPythonStack={
          currentPage.nodes.find(n => typeof n.data?.c4PythonStack === 'string')?.data?.c4PythonStack
        }
        savedIncludeLayer4Code={
          currentPage.nodes.find(n => typeof n.data?.c4IncludeL4 === 'boolean')?.data?.c4IncludeL4
        }
        onC4ProjectGenerated={async (result: GeneratedC4ProjectResult) => {
          if (!result.pages || result.pages.length === 0) return;
          const wsId = activeWorkspaceIdRef.current || activeWs.id || 'workspace1';
          const currentFilename = activeDiagramFilenameRef.current || activeWs.activeDiagramFilename || 'root.json';
          const nowIso = new Date().toISOString();
          const slug = (result.projectSlug || 'c4_project').replace(/[^a-z0-9_-]/gi, '_').toLowerCase();

          const [l1Raw, l2Raw, l3Raw, l4Raw] = result.pages;
          const childSaves: Array<{ filename: string; doc: DiagramDocument }> = [];

          // 1. Optional L4 Code Child Diagram
          let l4Filename: string | undefined;
          if (l4Raw) {
            l4Filename = workspaceService.getUniqueFilename(`${slug}_l4_code.json`, wsId);
            const l4PageClean: DiagramPage = {
              ...l4Raw,
              parentId: undefined,
            };
            const l4Doc: DiagramDocument = {
              id: `doc-${slug}-l4-${Date.now()}`,
              name: `${result.projectName} — L4 Code`,
              createdAt: nowIso,
              updatedAt: nowIso,
              activePageId: l4PageClean.id,
              settings: document.settings || { gridSnap: true, showGrid: true, theme: settings.theme, showMinimap: true },
              versions: [],
              pages: [l4PageClean],
            };
            childSaves.push({ filename: l4Filename, doc: l4Doc });
          }

          // 2. L3 Components Child Diagram (linked from primary L2 Container, links to L4 if present)
          let l3Filename: string | undefined;
          if (l3Raw) {
            l3Filename = workspaceService.getUniqueFilename(`${slug}_l3_components.json`, wsId);
            let l4Linked = false;
            const l3Nodes = l3Raw.nodes.map(n => {
              if (!l4Linked && l4Filename && n.type === 'c4-component') {
                l4Linked = true;
                const ref: ChildDiagramRef = {
                  id: `child_l4_${Date.now()}`,
                  filename: l4Filename,
                  title: 'L4 Code',
                  diagramType: 'c4',
                  createdAt: nowIso,
                };
                return {
                  ...n,
                  drilldownPageId: undefined,
                  childDiagrams: [ref],
                  childDiagramFilename: l4Filename,
                  childDiagramTitle: 'L4 Code',
                  childDiagramType: 'c4' as DiagramType,
                };
              }
              return { ...n, drilldownPageId: undefined };
            });
            const l3PageClean: DiagramPage = {
              ...l3Raw,
              parentId: undefined,
              nodes: l3Nodes,
            };
            const l3Doc: DiagramDocument = {
              id: `doc-${slug}-l3-${Date.now()}`,
              name: `${result.projectName} — L3 Components`,
              createdAt: nowIso,
              updatedAt: nowIso,
              activePageId: l3PageClean.id,
              settings: document.settings || { gridSnap: true, showGrid: true, theme: settings.theme, showMinimap: true },
              versions: [],
              pages: [l3PageClean],
            };
            childSaves.push({ filename: l3Filename, doc: l3Doc });
          }

          // 3. L2 Containers Child Diagram (linked from L1 System, links to L3)
          let l2Filename: string | undefined;
          if (l2Raw) {
            l2Filename = workspaceService.getUniqueFilename(`${slug}_l2_containers.json`, wsId);
            let l3Linked = false;
            const l2Nodes = l2Raw.nodes.map(n => {
              if (!l3Linked && l3Filename && n.type === 'c4-container') {
                l3Linked = true;
                const ref: ChildDiagramRef = {
                  id: `child_l3_${Date.now()}`,
                  filename: l3Filename,
                  title: 'L3 Components',
                  diagramType: 'c4',
                  createdAt: nowIso,
                };
                return {
                  ...n,
                  drilldownPageId: undefined,
                  childDiagrams: [ref],
                  childDiagramFilename: l3Filename,
                  childDiagramTitle: 'L3 Components',
                  childDiagramType: 'c4' as DiagramType,
                };
              }
              return { ...n, drilldownPageId: undefined };
            });
            const l2PageClean: DiagramPage = {
              ...l2Raw,
              parentId: undefined,
              nodes: l2Nodes,
            };
            const l2Doc: DiagramDocument = {
              id: `doc-${slug}-l2-${Date.now()}`,
              name: `${result.projectName} — L2 Containers`,
              createdAt: nowIso,
              updatedAt: nowIso,
              activePageId: l2PageClean.id,
              settings: document.settings || { gridSnap: true, showGrid: true, theme: settings.theme, showMinimap: true },
              versions: [],
              pages: [l2PageClean],
            };
            childSaves.push({ filename: l2Filename, doc: l2Doc });
          }

          // 4. Populate current L1 Context Page and link main c4-system node -> L2 Child Diagram
          let l2Linked = false;
          const l1BaseNodes = l1Raw.nodes.map(n => {
            if (!l2Linked && l2Filename && n.type === 'c4-system' && !n.data?.isExternal) {
              l2Linked = true;
              const ref: ChildDiagramRef = {
                id: `child_l2_${Date.now()}`,
                filename: l2Filename,
                title: 'L2 Containers',
                diagramType: 'c4',
                createdAt: nowIso,
              };
              return {
                ...n,
                drilldownPageId: undefined,
                childDiagrams: [ref],
                childDiagramFilename: l2Filename,
                childDiagramTitle: 'L2 Containers',
                childDiagramType: 'c4' as DiagramType,
              };
            }
            return { ...n, drilldownPageId: undefined };
          });

          // 4b. Add a visible Sticky Note on the L1 Context diagram explaining where files live & how to build/run them
          const filesFolder =
            result.outputDir ||
            workspaceService
              .getFullPath(wsId, 'root.json')
              .replace(/[/\\]data[/\\]root\.json$/i, `/scripts/generated_c4/${slug}`);
          const fileNamesList = (result.files || [])
            .map(f => `• ${f.filePath}`)
            .slice(0, 8)
            .join('\n');
          const moreCount = Math.max(0, (result.files || []).length - 8);
          const hasReqs =
            (result.requirements && result.requirements.length > 0) ||
            (result.files || []).some(f => f.filePath.toLowerCase() === 'requirements.txt');
          const runNoteText = [
            result.prompt ? `Prompt:\n${result.prompt}` : '',
            `Files Saved To:\n${filesFolder}`,
            fileNamesList
              ? `Generated Files (${result.files.length}):\n${fileNamesList}${moreCount > 0 ? `\n• ...and ${moreCount} more` : ''}`
              : '',
            `Build & Setup:\ncd "${filesFolder}"\npython -m venv .venv\n# Windows: .venv\\Scripts\\activate\n# macOS/Linux: source .venv/bin/activate${
              hasReqs ? '\npip install -r requirements.txt' : ''
            }`,
            `Run Application:\n${result.entryCommand || 'python -m app.main'}`,
          ]
            .filter(Boolean)
            .join('\n\n');

          const maxBottom = l1BaseNodes.reduce((maxY, n) => Math.max(maxY, n.y + n.height), 0);
          const buildRunNoteNode: DiagramNode = {
            id: `c4-l1-run-note-${Date.now()}`,
            type: 'sticky-note',
            label: `${result.projectName} — Build & Run Guide`,
            x: 320,
            y: Math.max(400, maxBottom + 40),
            width: 490,
            height: result.prompt ? 330 : 270,
            style: {
              fill: '#fef08a',
              stroke: '#eab308',
              strokeWidth: 1,
              textColor: '#713f12',
              rounded: 0,
            },
            data: {
              color: 'yellow',
              author: 'C4 Python Generator',
              c4Prompt: result.prompt || undefined,
            },
            documentation: {
              description: runNoteText,
              tags: ['c4', 'python', 'build-run'],
              status: 'approved',
            },
          };

          const l1Nodes = [...l1BaseNodes, buildRunNoteNode];

          const updatedPages = document.pages.map(page => {
            if (page.id !== activePageId) return page;
            return {
              ...page,
              title: l1Raw.title || `${result.projectName} — L1 Context`,
              diagramType: 'c4' as DiagramType,
              nodes: l1Nodes,
              edges: l1Raw.edges,
            };
          });

          const updatedDoc: DiagramDocument = {
            ...document,
            name:
              document.name === 'Untitled Diagram' || document.name === 'Root Architecture Model'
                ? result.projectName
                : document.name,
            pages: updatedPages,
            updatedAt: nowIso,
          };

          // Persist child diagram files to local store & server disk
          for (const item of childSaves) {
            workspaceService.saveCurrentDiagram(item.doc, item.filename, wsId);
            workspaceService.updateLocalDiagramCache(item.filename, item.doc, wsId);
          }

          persistDocument(updatedDoc);
          workspaceService.saveCurrentDiagram(updatedDoc, currentFilename, wsId);
          workspaceService.updateLocalDiagramCache(currentFilename, updatedDoc, wsId);
          setActiveWs({ ...workspaceService.getActiveWorkspace() });

          // Persist parent & child JSON files to disk in parallel
          try {
            await Promise.all([
              workspaceService.saveCurrentDiagramToServer(updatedDoc, currentFilename, wsId),
              ...childSaves.map(item => workspaceService.saveCurrentDiagramToServer(item.doc, item.filename, wsId)),
            ]);
            saveStatusRef.current = 'saved';
            setSaveStatus('saved');
          } catch {
            // already cached locally; keep unsaved indicator if disk write failed
          }
          setSelectedNodeIds(l1Nodes.map(n => n.id));
          setSelectedEdgeId(null);
          setImageNotice({
            type: 'success',
            message: `Created L1 Context + ${childSaves.length} linked child diagram(s) & ${result.files.length} Python files! Click "L2 Containers →" on the system node or open them in the left sidebar.`,
          });
        }}
      />

      <UnsavedChangesModal
        isOpen={isUnsavedModalOpen}
        targetDestinationName={pendingNavigation?.targetName}
        onSaveAndContinue={handleSaveAndContinue}
        onDiscardAndContinue={handleDiscardAndContinue}
        onCancel={handleCancelNavigation}
      />

      {/* Workspace Print & PDF Export Modal */}
      <WorkspacePrintModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        workspace={activeWs}
        currentDocument={document}
        currentFilename={activeWs.activeDiagramFilename}
        activePageId={activePageId}
        isDark={currentThemeDef.isDark}
      />

      {/* Change 2: Image Lightbox Modal to expand attached images to full size */}
      <ImageLightboxModal
        isOpen={!!lightboxData}
        image={lightboxData?.image || null}
        allImages={lightboxData?.allImages}
        onClose={() => setLightboxData(null)}
        onSelectImage={img => setLightboxData(prev => prev ? { ...prev, image: img } : null)}
        theme={settings.theme}
      />

      <ExampleFilePreviewModal
        isOpen={!!exampleFilePreview}
        url={exampleFilePreview?.url || null}
        label={exampleFilePreview?.label}
        onClose={() => setExampleFilePreview(null)}
        theme={settings.theme}
      />

      {/* Toast Notice for Image Upload */}
      {imageNotice && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl shadow-2xl border text-xs font-medium animate-in fade-in slide-in-from-top-4 duration-150 backdrop-blur-md bg-slate-900/95 border-slate-700 text-slate-100">
          {imageNotice.type === 'success' ? (
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : imageNotice.type === 'info' ? (
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{imageNotice.message}</span>
          <button
            type="button"
            onClick={() => setImageNotice(null)}
            className="ml-2 text-slate-400 hover:text-white p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Floating Audio Controller when description is being read aloud */}
      {speechState.isSpeaking && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2 rounded-full shadow-2xl border backdrop-blur-md bg-slate-900/95 border-emerald-500/40 text-slate-100 text-xs animate-in fade-in slide-in-from-bottom-3 duration-150">
          {speechState.isLoading ? (
            <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
          ) : (
            <Volume2 className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
          )}
          <div className="flex items-center gap-1.5 max-w-[200px] md:max-w-sm truncate">
            <span className="text-slate-400">
              {speechState.isLoading ? 'Preparing voice:' : 'Reading aloud:'}
            </span>
            <span className="font-semibold text-emerald-300 truncate">{speechState.label || 'Node Description'}</span>
          </div>
          <select
            value={speechState.voice || 'Kore'}
            onChange={e => speechManager.setVoice(e.target.value as TtsVoiceName)}
            className="bg-slate-800 border border-slate-700 hover:border-emerald-500/50 rounded-full px-2 py-0.5 text-[11px] text-slate-200 focus:outline-none cursor-pointer"
            title="Select reading voice"
          >
            {TTS_VOICES.map(v => (
              <option key={v.id} value={v.id}>
                {v.label} ({v.description})
              </option>
            ))}
          </select>
          {speechState.source === 'browser' && (
            <span
              className="text-[10px] text-amber-300/90 hidden sm:inline shrink-0"
              title={speechState.fallbackMessage || 'Using browser fallback voice'}
            >
              Browser voice
            </span>
          )}
          <button
            type="button"
            onClick={() => stopSpeaking()}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 hover:text-white text-[11px] font-semibold cursor-pointer transition-colors shrink-0 ml-1"
            title="Stop reading aloud"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>Stop</span>
          </button>
        </div>
      )}
    </div>
  );
}
