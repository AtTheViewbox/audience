import Layout from '../layout/layout';
import Fab from './Fab'
import CaseNextArrow from './CaseNextArrow'
import Tools from './Tools'
import SessionUsers from './SessionUsers'
import MedGemmaButton from './MedGemma/MedGemmaButton'
import SAM3SegmentButton from './SAM3SegmentButton'
import CompareNormal from './MedGemma/CompareNormal'
import AtlasOverlayMenu from './MedGemma/AtlasOverlayMenu'
import OnboardingOverlay from './OnboardingOverlay'
import DemoOnboardingOverlay from './DemoOnboardingOverlay'
import { isDemoMode, isPresenter } from '../lib/demoCase.js';
import { hasRevealableAnswer } from '../lib/heatmapNavigation.js';
import AnnotationPanel from './AnnotationPanel'
import AnswerKeyBoxLoader from './AnswerKeyBoxLoader'
import HeatmapOverlay from './HeatmapOverlay'
import QuestionAnswerOverlay from './QuestionAnswerOverlay'
import OwnerResultsOverlay from './OwnerResultsOverlay'
import StudyDescriptionButton from './StudyDescriptionButton'
import { Toaster } from 'sonner';
import { useLocation } from "react-router-dom";
import { useContext, useEffect, useState } from 'react';
import { UserContext } from '../context/UserContext';
import { DataContext, DataDispatchContext } from '../context/DataContext.jsx';
import { getShowMedGemmaButton, getShowSamButton, PREF_EVENT } from '../lib/userPreferences';
import { useAutoTransferSession } from '../hooks/useAutoTransferSession';

function MainPage() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isPreview = searchParams.get("preview") === "true";
  const demoMode = isDemoMode(location.search);
  const { userData } = useContext(UserContext).data;
  const {
    sessionId,
    sessionMeta,
    hostAnswerContentAvailable,
    persistedAnswerBoxes,
  } = useContext(DataContext).data;
  const { dispatch } = useContext(DataDispatchContext);
  const [prefTick, setPrefTick] = useState(0);

  const isSessionOwner = isPresenter({
    sessionId,
    userId: userData?.id,
    ownerId: sessionMeta?.owner,
    search: location.search,
  });

  // Skip auto-transfer work in preview mode; narrow hook deps avoid extra DB reads
  useAutoTransferSession({ enabled: !isPreview && !demoMode });

  useEffect(() => {
    const onPrefs = () => setPrefTick((t) => t + 1);
    window.addEventListener(PREF_EVENT, onPrefs);
    return () => window.removeEventListener(PREF_EVENT, onPrefs);
  }, []);

  const canRevealAnswer = hasRevealableAnswer({
    hostAnswerContentAvailable,
    persistedAnswerBoxes,
  });

  useEffect(() => {
    if (!isSessionOwner || !canRevealAnswer) return;

    const onKeyDown = (e) => {
      if (e.code !== "Space" && e.key !== " ") return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;
      e.preventDefault();
      dispatch({ type: "toggle_heatmap" });
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSessionOwner, canRevealAnswer, dispatch]);

  void prefTick;
  const showMedGemma = getShowMedGemmaButton(userData);
  const showSam = getShowSamButton(userData);

  return (
    isPreview ? (<Layout />) :
      <>
        <Layout />
        <Tools />
        <Fab />
        <CaseNextArrow />
        <SessionUsers />
        {/* Right-edge rail: MedGemma + Atlas side by side, same top/right inset */}
        <div
          className="fixed z-[90] flex flex-row items-center gap-2 pointer-events-none"
          style={{ top: 12, right: 12 }}
        >
          <div className="pointer-events-auto flex flex-row items-center gap-2">
            <AtlasOverlayMenu />
            {showSam ? <SAM3SegmentButton /> : null}
            {showMedGemma ? <MedGemmaButton /> : null}
            <StudyDescriptionButton />
            <OwnerResultsOverlay />
            {demoMode ? <DemoOnboardingOverlay /> : null}
            <QuestionAnswerOverlay />
          </div>
        </div>
        <CompareNormal />
        <AnswerKeyBoxLoader />
        <AnnotationPanel />
        <HeatmapOverlay />
        {demoMode ? null : <OnboardingOverlay />}
        <Toaster position="top-right" />
      </>
  )
}

export default MainPage;