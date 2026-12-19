// Camera Studio - state.js
// All values that change while the app runs (switches, tracks, counters)
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 3. STATE (ZERO HEAVY AI AT STARTUP)
// =========================================================================
let currentTab = 'tab-ai';
let currentStream = null;
let animationFrameId = null;
let isDetectingFrame = false;
let lastDetectRunPerf = 0;

let isDetectionEnabled = false;
let isMirrored = false;
// v19 camera frame layout (remembered per device). Phones start with a full-width frame pinned on top.
const isPhoneLike = window.innerWidth <= 640 ||
    (Boolean(window.matchMedia) && window.matchMedia('(pointer: coarse)').matches && window.innerHeight <= 640);
let frameShape = 'auto';
let frameFit = 'cover';
let frameSizePct = isPhoneLike ? 100 : 75;
let isFramePinned = isPhoneLike;
let isStageFull = false;
let preferredFacing = 'user';
let wakeLockSentinel = null;
let wakeLockPending = false;
let isSoundAlertEnabled = false;
let confidenceThreshold = 0.50;

let isFullBodyEnabled = false;
let isFaceBoxEnabled = false;
let isEyeTrackingEnabled = false;
let isMoodTrackingEnabled = false;
let isAgeGenderEnabled = false;
let isFaceRecogEnabled = false;
let isAutoEnrollUnknownEnabled = false;
let isAutoImproveProfilesEnabled = true;     // v21: profiles grow by themselves (angle slots)
let liveIdEngine = 'fast_tiny';
let isShowMatchDistEnabled = false;
let isMultiPersonUnique = true;
let isShowUnknownEnabled = true;
let faceFilterMode = 'all';
let maxFacesLimit = 6;
let isCrowdMode = false;          // v28 experimental: everyone gets a box, names one by one, no mood, no auto save

let isAutoLogEnabled = false;
let isLieMeterEnabled = false;
let isTurboMode = true;
let isFaceRoiBoostEnabled = true;
let isEnhanceEnabled = false;
let enhanceBrightness = 115;
let enhanceContrast = 115;
let enhanceSaturation = 110;
let speedProfile = 'balanced';
let saveStartupEnabled = false;

let moodConfidenceFloor = 0.25;
let moodEmaAlpha = 0.38;
let moodHoldMs = 650;
let moodSubtleBoost = 0.40;     // 0..1 — lifts weak moods that hide behind "Neutral 99%"
let isMeshMoodEnabled = false;   // v22 "Precise Mood": face mesh model (loaded only when switched on)
let isMoodMemoryEnabled = false; // v22 "Personal Mood Memory": each saved person's own normal face
let isMoodCuesEnabled = true;   // face-shape cues (mouth corners / brows) with auto-learned resting face
let isShowVibeOnBoxEnabled = false;
let isAdvancedVibeEnabled = false;
let isUseRestingBaselineEnabled = false;
let sessionRestingBaseline = null;
let isCalibratingResting = false;
const enabledMoods = {};
Object.keys(MOOD_CONFIG).forEach(k => { enabledMoods[k] = true; });
const moodPillRefs = {};

let arPropMode = 'none';
let cameraTheme = 'normal';
let privacyMaskMode = 'none';
let isBattleEnabled = false;
let isAutoSmileEnabled = false;
let isDrowsyAlarmEnabled = false;
let drowsyHoldSeconds = 2.0;

let cocoModel = null;
const modelLoaded = {
    coco: false, tinyFace: false, tinyLandmark: false, ssdFace: false,
    fullLandmark: false, expression: false, recognition: false, ageGender: false
};
const modelPromises = {};
let lastFaceError = '';

let lastPredictions = [];
let lastFaces = [];
let lastMoodDetections = [];
let lastDetWidth = 320;
let lastDetHeight = 180;
let eyeTrail = [];
let liveTracks = [];
let nextTrackId = 1;
// v18 fast engine state
let activeFaceTracks = [];      // faces being followed right now
let lastFullDetectTs = 0;
let forceRedetect = false;
let lastCocoTs = 0;
let cachedPersonPreds = [];
let liveFrameCounter = 0;
let lastUiRefreshPerf = 0;
let lastUiSignature = '';
let moodTimeline = [];          // [{ ts, key, conf }] for the 60s ribbon
let lastMoodTimelinePushTs = 0;
let lastStressTs = 0;
let lastCanvasSyncPerf = 0;
let frameGrabbedFor = -1;

let framesSinceLastFps = 0;
let lastFpsUpdateTime = performance.now();
let previousPersonCount = 0;
let lastAlertTimestamp = 0;

let dbInstance = null;
let usingIndexedDb = false;
let enrolledProfiles = [];
let faceMatchThreshold = 0.55;
let runnerUpMargin = 0.05;
let activeSampleManagerName = null;
let clearConfirmArmed = false;
let clearConfirmTimer = null;
let isBusyWithModalFlow = false;

// Auto-Save Unknown (6-frame verified) + Auto-Improve cooldowns
let pendingNewFaces = [];          // v20: one small group of samples per NEW face being learned (several at once)
let nextNewFaceId = 1;
let activeFacePrompt = null;       // the "same person?" question that is on screen right now
let focusTrackId = null, focusName = null, focusSeenTs = 0;   // v30: the face the user tapped (the panels follow it)
let isPickingWrongFace = false;    // "Wrong name?" was pressed and the user must tap the face
let pickWrongFaceTimer = null;
const lastAutoImproveByProfile = {};

let sessionLogs = [];
let lastLogTimestamp = 0;
let moodDurationMs = {};
let lastMoodTickTs = 0;
let lastMoodChartRenderTs = 0;

let audioCtx = null;
let micStream = null;
let micAnalyser = null;
let micDataBuffer = null;
let micFreqBuffer = null;
let isMicEnabled = false;
let currentMicEnergy = 0;
let currentPitchHz = 0;
let micNoiseFloor = 12;
let pitchBaselineHz = 0;
let smoothedStress = 0;
let blinkBaselinePerMin = 16;
let gazeShiftTimestamps = [];
let moodShiftTimestamps = [];
let blinkTimestamps = [];
let lastGazeDir = 'Center';
let lastMoodKeyForShift = '';
let eyesCurrentlyClosed = false;
let eyesClosedSince = 0;
let lastCueEventTs = 0;
let cueEvents = [];
let polygraphHistory = [];
let lastPolygraphPushTs = 0;
let isCalibrating = false;
let isQuestionActive = false;
let questionStartTs = 0;
let questionFirstSpeechTs = 0;
let questionStats = null;
let verdictHideTimer = null;

let laughGameActive = false;
let laughGameStart = 0;
let laughGameBestScore = parseFloat(localStorage.getItem(STORAGE_KEYS.LAUGH_BEST) || '0');
let blinkGameActive = false;
let blinkGameStart = 0;
let blinkGameBestScore = parseFloat(localStorage.getItem(STORAGE_KEYS.BLINK_BEST) || '0');
let battleScores = { p1: 0, p2: 0 };
let lastBattlePointTs = 0;
let autoSmileCooldownUntil = 0;
let autoSmileCountVal = 0;
let lastDrowsyAlertTs = 0;
let drowsyResetTimer = null;

let mediaRecorder = null;
let recordedChunks = [];
let recordedVideoUrl = null;
let recordedAudioTrack = null;
let isRecording = false;
let recordStartTs = 0;
let recordTimerInterval = null;

let currentPhotoImg = null;
let currentPhotoFilename = 'photo';
let lastPhotoAnalysis = null;
let highlightedPhotoFaceIdx = -1;
