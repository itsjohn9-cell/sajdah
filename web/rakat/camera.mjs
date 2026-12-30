import {
  RakatCounter,
  standingCalibration,
  classifyPose,
  diagnosePlacement,
  selectPrimaryPose,
  DEFAULT_MAT_CALIBRATION,
} from "./counter.mjs";
import { LightingMonitor, computeMeanLuminance } from "./lighting.mjs";
import {
  PoseEvidence,
  MotionStabilityFilter,
  readNativeSensors,
  sensorOrientation,
} from "./sensors.mjs";

const ALGORITHM_VERSION = "sensor-assisted-v3";

export function feedbackSnapshot() {
  return {
    sessionId, algorithmVersion: ALGORITHM_VERSION,
    target: counter.target, detectedRakat: counter.rakats.length,
    detectedSajdahs: counter.rakats.length * 2 + counter.sajdahs,
    interruptions, completed: counter.complete,
    transitions: transitions.map(item => ({ ...item })),
  };
}

export function getTransitions() {
  return transitions.map(item => ({ ...item }));
}

export function getLocalDiagnostics() {
  return {
    algorithmVersion: ALGORITHM_VERSION, mode: calibration?.mode ?? null,
    signal: { ...lastEvidence }, sensors: { ...latestSensors }, sensorError,
    rakats: counter.rakats.map(rakat => ({
      ...rakat, observed: { ...rakat.observed }, sources: [...(rakat.sources || [])],
    })),
  };
}

function cleanText(value, maximum) {
  return [...String(value)]
    .filter(character => {
      const code = character.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .trim()
    .slice(0, maximum);
}

export async function getFeedbackDiagnostics() {
  const cached = !stream && !starting ? lastSessionDiagnostics : null;
  const nativeInfo = readDeviceMetadata();
  let browserHints = {};
  if (typeof navigator !== "undefined" && navigator.userAgentData?.getHighEntropyValues) {
    try {
      browserHints = await navigator.userAgentData.getHighEntropyValues([
        "model", "platformVersion", "fullVersionList",
      ]);
    } catch (error) {
      console.error("Sajdah browser metadata unavailable", error);
      deviceMetadataError = "Detailed browser metadata unavailable.";
    }
  }
  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  const androidVersion = /Android\s+([\d.]+)/i.exec(userAgent)?.[1] || "";
  const userAgentModel = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]+)?\s*[;)]/i.exec(userAgent)?.[1]?.trim() || "";
  const browserMatch = /(Edg|SamsungBrowser|CriOS|Chrome|Firefox|Version)\/([\d.]+)/.exec(userAgent);
  const hintedBrowser = browserHints.fullVersionList?.find(item =>
    /Edge|Chrome|Chromium|Firefox|Safari/i.test(item.brand))?.version || "";
  const device = {
    manufacturer: nativeInfo.manufacturer || "",
    model: nativeInfo.model || browserHints.model || userAgentModel,
    osVersion: nativeInfo.osVersion || browserHints.platformVersion || androidVersion,
    appVersion: nativeInfo.appVersion || "",
    browserVersion: browserMatch ? `${browserMatch[1]} ${browserMatch[2]}` : hintedBrowser,
    webViewVersion: nativeInfo.webViewVersion || "",
    platform: nativeInfo.platform || browserHints.platform ||
      (/Android/i.test(userAgent) ? "Android" : typeof navigator === "undefined" ? "" : navigator.platform || ""),
  };
  if (!device.appVersion && typeof fetch === "function" &&
      (typeof navigator === "undefined" || navigator.onLine !== false)) {
    try {
      const response = await fetch(new URL("../version.json", import.meta.url), {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        deviceMetadataError = `App version lookup unavailable (HTTP ${response.status}).`;
      } else {
        const version = await response.json();
        device.appVersion = `${version.version || ""}${version.build_number ? `+${version.build_number}` : ""}`;
      }
    } catch (error) {
      console.error("Sajdah app version lookup failed", error);
      deviceMetadataError = "App version lookup unavailable.";
    }
  }

  const tracking = cached || feedbackTrackingSnapshot();
  return {
    trackingState: tracking.trackingState,
    status: tracking.status,
    placement: tracking.placement,
    calibrationMode: tracking.calibrationMode,
    calibrated: tracking.calibrated,
    phase: tracking.phase,
    lastPosture: tracking.lastPosture,
    lightingCondition: tracking.lightingCondition,
    sensorError: tracking.sensorError,
    deviceMetadataError,
    frameCounts: {
      camera: tracking.cameraFrames,
      pose: tracking.poseFrames,
      classified: tracking.classifiedFrames,
      unknown: tracking.unknownFrames,
      noPose: tracking.noPoseFrames,
      unclassifiedPose: tracking.unclassifiedPoseFrames,
      calibration: tracking.calibrationFrames,
      calibrationPose: tracking.calibrationPoseFrames,
      calibrationNoPose: tracking.calibrationNoPoseFrames,
      calibrationNotUpright: tracking.calibrationNotUprightFrames,
      calibrationUnstable: tracking.calibrationUnstableFrames,
      multiplePerson: tracking.multiplePersonFrames,
      lastPoseCount: tracking.lastPoseCount,
    },
    camera: {
      width: tracking.cameraWidth,
      height: tracking.cameraHeight,
      durationMs: tracking.cameraDurationMs,
      screenLightEnabled: tracking.screenLightEnabled,
      diagnosticRecordingEnabled: tracking.diagnosticRecordingEnabled,
      recordingSupported: tracking.recordingSupported,
    },
    sensorAvailability: tracking.sensorAvailability,
    device: Object.fromEntries(Object.entries(device).map(([key, value]) => [
      key, typeof value === "string" ? cleanText(value, 100) : "",
    ])),
    browser: userAgent.slice(0, 300),
    viewport: `${typeof innerWidth === "number" ? innerWidth : 0}x${typeof innerHeight === "number" ? innerHeight : 0}`,
    screen: {
      width: typeof screen === "undefined" ? 0 : screen.width,
      height: typeof screen === "undefined" ? 0 : screen.height,
      pixelRatio: typeof devicePixelRatio === "number" ? Math.min(8, Math.max(0.5, devicePixelRatio)) : 1,
    },
  };
}

export function getRecordedVideoUrl() {
  return recordedVideoUrl;
}

export function stopForFeedback() {
  if (stream || starting) stop("Camera stopped for feedback. Estimates retained.");
}

let previousSajdahCount = 0;
let previousRakatCount = 0;
let audioCuesEnabled = true;
let audioContext = null;
let focusMode = false;
let nightTheme = false;
let sensorOnlySession = false;
let lastElapsedMs = 0;
let userToggledScreenLight = false;
let currentLanguage = "en";
const PREFS_KEY = "sijda.rakat.prefs.v1";

const RAKAT_STRINGS = {
  en: {
    heading: "Sajdah · Auto Rakat",
    badge: "Experimental estimates",
    startCamera: "Start camera",
    startSensors: "Start sensors",
    stop: "Stop",
    doneReview: "Done / Report Issue",
    focus: "Focus view",
    focusExit: "Exit focus",
    night: "Night theme",
    day: "Day theme",
    undo: "Undo rakat",
    resume: "Restart rakat",
    reset: "New session",
    sensorPlaceholder: "Hardware sensor-only mode active (camera off; counting from room light & proximity).",
    cameraPlaceholder: "Camera off. Tap Start Camera below. In Flat on Mat mode, tracking starts immediately.",
  },
  ar: {
    heading: "سجدة · العداد التلقائي",
    badge: "تقديرات تجريبية",
    startCamera: "تشغيل الكاميرا",
    startSensors: "تشغيل المستشعرات",
    stop: "إيقاف",
    doneReview: "إنهاء / إبلاغ",
    focus: "وضع التركيز",
    focusExit: "إنهاء التركيز",
    night: "الوضع الليلي",
    day: "الوضع النهاري",
    undo: "تراجع ركعة",
    resume: "إعادة الركعة",
    reset: "جلسة جديدة",
    sensorPlaceholder: "وضع المستشعرات فقط نشط (الكاميرا متوقفة؛ العد عبر الإضاءة والقرب).",
    cameraPlaceholder: "الكاميرا متوقفة. اضغط تشغيل الكاميرا بالأسفل.",
  },
  ur: {
    heading: "سجدہ · آٹومیٹک رکعت",
    badge: "تجرباتی اندازے",
    startCamera: "کیمرہ شروع کریں",
    startSensors: "سینسر شروع کریں",
    stop: "روکیں",
    doneReview: "مکمل / رپورٹ",
    focus: "فوکس موڈ",
    focusExit: "فوکس بند کریں",
    night: "نائٹ تھیم",
    day: "ڈے تھیم",
    undo: "رکعت واپس لیں",
    resume: "رکعت دوبارہ شروع",
    reset: "نیا سیشن",
    sensorPlaceholder: "صرف ہارڈویئر سینسر فعال ہیں (کیمرہ بند ہے)۔",
    cameraPlaceholder: "کیمرہ بند ہے۔ نیچے کیمرہ شروع کریں دبائیں۔",
  },
  ms: {
    heading: "Sajdah · Rakaat Auto",
    badge: "Anggaran eksperimen",
    startCamera: "Mula kamera",
    startSensors: "Mula sensor",
    stop: "Henti",
    doneReview: "Selesai / Lapor",
    focus: "Paparan fokus",
    focusExit: "Keluar fokus",
    night: "Tema malam",
    day: "Tema siang",
    undo: "Batal rakaat",
    resume: "Mula semula rakaat",
    reset: "Sesi baharu",
    sensorPlaceholder: "Mod sensor sahaja aktif (kamera dimatikan).",
    cameraPlaceholder: "Kamera dimatikan. Ketik Mula kamera di bawah.",
  },
  tr: {
    heading: "Sajdah · Otomatik Rekat",
    badge: "Deneysel tahminler",
    startCamera: "Kamerayı başlat",
    startSensors: "Sensörleri başlat",
    stop: "Durdur",
    doneReview: "Tamamla / Bildir",
    focus: "Odak görünümü",
    focusExit: "Odaktan çık",
    night: "Gece teması",
    day: "Gündüz teması",
    undo: "Rekatı geri al",
    resume: "Rekatı sıfırla",
    reset: "Yeni oturum",
    sensorPlaceholder: "Yalnızca donanım sensörü modu etkin (kamera kapalı).",
    cameraPlaceholder: "Kamera kapalı. Başlamak için aşağıya dokunun.",
  },
};

function applyLanguage(lang) {
  currentLanguage = Object.prototype.hasOwnProperty.call(RAKAT_STRINGS, lang) ? lang : "en";
  if ($("lang-select") && $("lang-select").value !== currentLanguage) {
    $("lang-select").value = currentLanguage;
  }
  const root = typeof document !== "undefined" ? document.documentElement : null;
  if (root) {
    root.lang = currentLanguage;
    root.dir = currentLanguage === "ar" || currentLanguage === "ur" ? "rtl" : "ltr";
  }
  const dict = RAKAT_STRINGS[currentLanguage];
  if (typeof document !== "undefined" && typeof document.querySelector === "function") {
    const h1 = document.querySelector(".summary-top h1");
    const badge = document.querySelector(".badge-warn");
    if (h1) h1.textContent = dict.heading;
    if (badge) badge.textContent = dict.badge;
  }
  if ($("stop")) $("stop").textContent = dict.stop;
  if ($("done-review")) $("done-review").textContent = dict.doneReview;
  if ($("focus-mode")) $("focus-mode").textContent = focusMode ? dict.focusExit : dict.focus;
  if ($("night-theme")) $("night-theme").textContent = nightTheme ? dict.day : dict.night;
  if ($("undo")) $("undo").textContent = dict.undo;
  if ($("resume")) $("resume").textContent = dict.resume;
  if ($("reset")) $("reset").textContent = dict.reset;
  if ($("start") && !starting) {
    const sensorMode = $("placement")?.value === "mat" && getMatEngineMode() === "sensors";
    $("start").textContent = sensorMode ? dict.startSensors : dict.startCamera;
  }
}

function isSessionRunning() {
  return Boolean(stream) || sensorOnlySession;
}

function getSensitivityMode() {
  const value = $("sensitivity")?.value;
  return ["strict", "balanced", "sensitive"].includes(value) ? value : "balanced";
}

function getMatEngineMode() {
  const value = $("mat-engine")?.value;
  return ["ai", "fast", "sensors"].includes(value) ? value : "ai";
}

function getAutoScreenLight() {
  const el = $("auto-screen-light");
  return el && typeof el.checked === "boolean" ? el.checked : true;
}

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function loadPreferences() {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") return;
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (prefs && typeof prefs === "object") {
      if ([2, 3, 4].includes(prefs.target) && $("target")) {
        $("target").value = String(prefs.target);
      }
      if (["mat", "auto"].includes(prefs.placement) && $("placement")) {
        $("placement").value = prefs.placement;
      }
      if (["strict", "balanced", "sensitive"].includes(prefs.sensitivity) && $("sensitivity")) {
        $("sensitivity").value = prefs.sensitivity;
      }
      if (["ai", "fast", "sensors"].includes(prefs.matEngine) && $("mat-engine")) {
        $("mat-engine").value = prefs.matEngine;
      }
      if (typeof prefs.audioCues === "boolean") {
        audioCuesEnabled = prefs.audioCues;
      }
      if (typeof prefs.autoScreenLight === "boolean" && $("auto-screen-light")) {
        $("auto-screen-light").checked = prefs.autoScreenLight;
      }
      if (typeof prefs.nightTheme === "boolean") {
        nightTheme = prefs.nightTheme;
      }
      if (typeof prefs.language === "string" && Object.prototype.hasOwnProperty.call(RAKAT_STRINGS, prefs.language)) {
        currentLanguage = prefs.language;
      }
    }
  } catch {}
  try {
    const hash = typeof location !== "undefined" ? String(location.hash || "") : "";
    const match = /lang=(en|ar|ur|ms|tr)\b/.exec(hash);
    if (match) currentLanguage = match[1];
  } catch {}
  applyLanguage(currentLanguage);
}

function savePreferences() {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.setItem !== "function") return;
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      target: Number($("target")?.value) || 2,
      placement: $("placement")?.value === "auto" ? "auto" : "mat",
      sensitivity: getSensitivityMode(),
      matEngine: getMatEngineMode(),
      audioCues: audioCuesEnabled,
      autoScreenLight: getAutoScreenLight(),
      nightTheme,
      language: currentLanguage,
    }));
  } catch {}
}

function getAudioContext() {
  try {
    const AudioCtx = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return null;
    audioContext ??= new AudioCtx();
    if (audioContext.state === "suspended" && typeof audioContext.resume === "function") {
      audioContext.resume().catch(() => {});
    }
    return audioContext;
  } catch {
    return null;
  }
}

function playToneNotes(notes) {
  if (!audioCuesEnabled) return;
  const ctx = getAudioContext();
  if (!ctx || typeof ctx.createOscillator !== "function") return;
  try {
    let startAt = ctx.currentTime + 0.01;
    for (const [freq, durationSec, gainLevel = 0.08, gapSec = 0.06] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(gainLevel, startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + durationSec + 0.02);
      startAt += durationSec + gapSec;
    }
  } catch {}
}

function triggerHaptic(type = "light") {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      if (type === "sajdah") {
        navigator.vibrate([65, 45, 65]); // Crisp double pulse for Sajdah 1
      } else if (type === "stand") {
        navigator.vibrate(90); // Single pulse for rise to next Rakat
      } else if (type === "tashahhud") {
        navigator.vibrate([140, 80, 140]); // Distinct double-hold for stay seated (Tashahhud)
      } else if (type === "complete" || type === "rakat") {
        navigator.vibrate([180, 90, 220, 90, 260]); // Celebration pulse on completion
      } else {
        navigator.vibrate(50);
      }
    }
  } catch {}
}

function triggerCueFeedback(type) {
  triggerHaptic(type);
  if (type === "sajdah") {
    playToneNotes([[440, 0.08, 0.05]]);
  } else if (type === "stand") {
    playToneNotes([[494, 0.09, 0.06]]);
  } else if (type === "tashahhud") {
    playToneNotes([[587, 0.14, 0.1], [784, 0.18, 0.1]]);
  } else if (type === "complete") {
    playToneNotes([[523, 0.12, 0.09], [659, 0.12, 0.09], [784, 0.24, 0.11]]);
  }
}

export function computePrayerCue({
  completedRakats = 0,
  currentSajdahs = 0,
  target = 2,
  phase = "standing",
  active = false,
  paused = false,
  complete = false,
} = {}) {
  if (complete) {
    return { tone: "complete", headline: `All ${target} rakats complete · Tasleem` };
  }
  if (paused) {
    return { tone: "neutral", headline: "Tracking paused · Check placement to resume" };
  }
  if (!active) {
    return { tone: "neutral", headline: "Ready · Lay phone flat beside mat and tap Start" };
  }
  const activeRakat = completedRakats + 1;
  if (phase === "exit" && currentSajdahs === 2) {
    if (activeRakat === 2 || activeRakat === target) {
      return {
        tone: "tashahhud",
        headline: activeRakat === target
          ? `Final Sajdah 2 ✓ · Stay seated for Tashahhud & Tasleem`
          : `Rakat 2 Sajdah 2 ✓ · Stay seated for Tashahhud`,
      };
    }
    return {
      tone: "stand",
      headline: `Rakat ${activeRakat} Sajdah 2 ✓ · Rise for Rakat ${activeRakat + 1}`,
    };
  }
  if (currentSajdahs === 1) {
    return {
      tone: "sajdah",
      headline: phase === "secondSajdah"
        ? `Rakat ${activeRakat} · Sit detected — ready for Sajdah 2`
        : `Rakat ${activeRakat} · Sajdah 1 ✓`,
    };
  }
  return {
    tone: "neutral",
    headline: `Tracking Rakat ${activeRakat} of ${target}`,
  };
}
let counter = new RakatCounter(2, { adaptive: true });
let stream = null;
const $ = id => (typeof document !== "undefined" && typeof document.getElementById === "function") ? document.getElementById(id) : null;
const video = $("video");
let detector = null;
let starting = false;
let generation = 0;
let frame = 0;
let calibration = null;
let calibrating = false;
let calibrationSince = null;
let baseline = null;
let baselineCondition = null;
let lastVideoTime = -1;
let lastInference = 0;
let frameWaitSince = null;
let sessionId = crypto.randomUUID();
let interruptions = 0;
let firstObservation = null;
let calibMultipleFrames = 0;
let multipleFrames = 0;
let multipleClearFrames = 0;  // counts consecutive non-multiple frames while paused by multi-person
const transitions = [];
const lightButton = $("screen-light");
const lightStatus = $("screen-light-status");
const lightingStatus = $("lighting-status");
const lightCanvas = document.createElement("canvas");
lightCanvas.width = 32;
lightCanvas.height = 24;
let lightContext = null;
let lightingMonitor = new LightingMonitor();
let lastLightSample = null;
let lastLuminance = null;
let lightingFailed = false;
let screenLight = false;
let orientation = "unknown";
let devicePitch = null;
let deviceRoll = null;
let browserOrientation = null;
let browserMotion = null;
let latestSensors = {};
let sensorError = "";
let lastEvidence = { posture: "unknown", source: "none", released: false };
const poseEvidence = new PoseEvidence();
const motionFilter = new MotionStabilityFilter(300);
let matStartedAt = 0;
let motionClearFrames = 0;
let calibrationPitch = null;
let calibrationRoll = null;
let lastPoseTime = 0;
let mediaRecorder = null;
let recordedChunks = [];
let recordedVideoUrl = null;
let statusText = "Camera off. Allow camera access only when you are ready.";
let lastSessionDiagnostics = null;
let deviceMetadataError = "";
let cameraStartedAt = null;
let cameraFrames = 0;
let poseFrames = 0;
let classifiedFrames = 0;
let unknownFrames = 0;
let noPoseFrames = 0;
let unclassifiedPoseFrames = 0;
let calibrationFrames = 0;
let calibrationPoseFrames = 0;
let calibrationNoPoseFrames = 0;
let calibrationNotUprightFrames = 0;
let calibrationUnstableFrames = 0;
let multiplePersonFrames = 0;
let lastPoseCount = 0;

function readDeviceMetadata() {
  if (!window.SijdaSensors || typeof window.SijdaSensors.getDeviceInfo !== "function") return {};
  try {
    const info = JSON.parse(window.SijdaSensors.getDeviceInfo());
    if (!info || typeof info !== "object" || Array.isArray(info)) {
      throw new Error("Invalid native device metadata");
    }
    return info;
  } catch (error) {
    console.error("Sajdah native device metadata unavailable", error);
    deviceMetadataError = "Native device details unavailable.";
    return {};
  }
}

function feedbackTrackingSnapshot() {
  const resolutionWidth = video?.videoWidth || 0;
  const resolutionHeight = video?.videoHeight || 0;
  const state = counter.complete ? "complete"
    : starting ? "starting"
      : calibrating ? "calibrating"
        : !stream ? "stopped"
          : counter.paused ? "paused" : "tracking";
  const available = key => Number.isFinite(latestSensors[key]);
  return {
    trackingState: state,
    status: cleanText(statusText, 300),
    placement: $("placement")?.value === "mat" ? "mat" : $("placement")?.value === "auto" ? "auto" : "unknown",
    calibrationMode: calibration?.mode || "none",
    calibrated: Boolean(calibration),
    cameraFrames, poseFrames, classifiedFrames, unknownFrames, noPoseFrames,
    unclassifiedPoseFrames, calibrationFrames, calibrationPoseFrames,
    calibrationNoPoseFrames, calibrationNotUprightFrames, calibrationUnstableFrames,
    multiplePersonFrames,
    lastPoseCount, lastPosture: lastEvidence.posture || "unknown",
    phase: counter.phase,
    cameraWidth: resolutionWidth, cameraHeight: resolutionHeight,
    cameraDurationMs: cameraStartedAt === null ? 0 : Math.min(
      86_400_000, Math.max(0, Math.round(performance.now() - cameraStartedAt)),
    ),
    lightingCondition: lightingMonitor.condition || "unknown",
    screenLightEnabled: screenLight,
    sensorAvailability: {
      camera: Boolean(stream),
      proximity: typeof latestSensors.proximity === "boolean",
      light: available("lux"),
      orientation: available("pitch") && available("roll"),
      accelerometer: available("acceleration"),
      gyroscope: available("rotationRate"),
    },
    diagnosticRecordingEnabled: Boolean($("record-test-video")?.checked),
    recordingSupported: typeof MediaRecorder !== "undefined",
    sensorError: cleanText(sensorError, 100),
  };
}

function resetFeedbackDiagnostics() {
  lastSessionDiagnostics = null;
  deviceMetadataError = "";
  cameraStartedAt = null;
  cameraFrames = poseFrames = classifiedFrames = unknownFrames = noPoseFrames = 0;
  unclassifiedPoseFrames = calibrationFrames = calibrationPoseFrames = 0;
  calibrationNoPoseFrames = calibrationNotUprightFrames = 0;
  calibrationUnstableFrames = multiplePersonFrames = 0;
  lastPoseCount = 0;
}

function resetEvidence() {
  poseEvidence.reset();
  motionFilter.reset();
  lastLuminance = null;
  lastEvidence = { posture: "unknown", source: "none", released: false };
}

function restartCurrentTracking() {
  counter.restartCurrent();
  resetEvidence();
  previousRakatCount = counter.rakats.length;
  previousSajdahCount = counter.rakats.length * 2;
}

function startRecording(mediaStream) {
  recordedChunks = [];
  if (recordedVideoUrl) {
    try { URL.revokeObjectURL(recordedVideoUrl); } catch {}
    recordedVideoUrl = null;
  }
  const recordCheckbox = $("record-test-video");
  const recordingStatus = $("recording-status");
  if (recordCheckbox && !recordCheckbox.checked) {
    if (recordingStatus) recordingStatus.textContent = "Diagnostic recording is off. No video is recorded or uploaded.";
    return;
  }
  if (typeof MediaRecorder === "undefined") {
    if (recordingStatus) recordingStatus.textContent = "This browser does not support local video recording. Camera counting can still be used.";
    return;
  }
  try {
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
      ? "video/webm;codecs=vp8"
      : MediaRecorder.isTypeSupported("video/webm")
        ? "video/webm"
        : MediaRecorder.isTypeSupported("video/mp4")
          ? "video/mp4"
          : "";
    const options = mimeType ? { mimeType } : undefined;
    const recorder = new MediaRecorder(mediaStream, options);
    mediaRecorder = recorder;
    recorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    recorder.onerror = event => {
      const error = event.error || new Error("Recording failed.");
      console.error("Sijda diagnostic video recording failed", error);
      if (recordingStatus) recordingStatus.textContent = `Local recording failed: ${error.message}. No video was uploaded.`;
    };
    recorder.onstop = () => {
      if (recordedChunks.length > 0) {
        const type = recorder.mimeType || "video/webm";
        const blob = new Blob(recordedChunks, { type });
        recordedVideoUrl = URL.createObjectURL(blob);
        const player = $("diagnostic-video-player");
        const downloadBtn = $("download-video-btn");
        const container = $("video-recording-container");
        if (player) player.src = recordedVideoUrl;
        if (downloadBtn) {
          downloadBtn.href = recordedVideoUrl;
          downloadBtn.download = `sijda-prayer-test-${Date.now()}.${type.includes("mp4") ? "mp4" : "webm"}`;
        }
        if (container) container.hidden = false;
        if (recordingStatus) recordingStatus.textContent = "Local recording ready to review or download. It stays on this device and is never uploaded.";
      } else if (recordingStatus && !recordingStatus.textContent.startsWith("Local recording failed:")) {
        recordingStatus.textContent = "No video data was recorded. Counting feedback can still be submitted.";
      }
    };
    recorder.start(1000);
    if (recordingStatus) recordingStatus.textContent = "Recording locally on this device. Stop the test to review or download; video is never uploaded.";
  } catch (error) {
    console.error("Sijda diagnostic video recording failed to start", error);
    if (recordingStatus) recordingStatus.textContent = `Local recording could not start: ${error.message}. Camera counting can still be used.`;
  }
}

function stopRecording(discard = false) {
  const recordingStatus = $("recording-status");
  if (discard) {
    recordedChunks = [];
    if (mediaRecorder) {
      mediaRecorder.ondataavailable = null;
      mediaRecorder.onstop = null;
    }
    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
    recordedVideoUrl = null;
    const player = $("diagnostic-video-player");
    const downloadButton = $("download-video-btn");
    const container = $("video-recording-container");
    if (player) player.removeAttribute("src");
    if (downloadButton) downloadButton.removeAttribute("href");
    if (container) container.hidden = true;
    if (recordingStatus) recordingStatus.textContent = "Recording discarded. No video was uploaded.";
  }
  if (mediaRecorder && mediaRecorder.state !== "inactive") {
    try { mediaRecorder.stop(); } catch (error) {
      console.error("Sijda diagnostic video recording could not stop", error);
      if (recordingStatus) recordingStatus.textContent = `Local recording could not be finalized: ${error.message}.`;
    }
  }
  mediaRecorder = null;
}

if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("deviceorientation", event => {
    if (stream && Number.isFinite(event.beta) && Number.isFinite(event.gamma)) {
      browserOrientation = { pitch: event.beta, roll: event.gamma, time: performance.now() };
    }
  });
  window.addEventListener("devicemotion", event => {
    if (!stream) return;
    const a = event.acceleration;
    const g = event.accelerationIncludingGravity;
    const r = event.rotationRate;
    const vector = value => value && [value.x, value.y, value.z].every(Number.isFinite)
      ? Math.hypot(value.x, value.y, value.z) : null;
    const acceleration = vector(a);
    const gravity = vector(g);
    browserMotion = {
      acceleration: acceleration ?? (gravity === null ? null : Math.abs(gravity - 9.80665)),
      rotationRate: r && [r.alpha, r.beta, r.gamma].every(Number.isFinite)
        ? Math.hypot(r.alpha, r.beta, r.gamma) * Math.PI / 180 : null,
      time: performance.now(),
    };
  });
}

function setSensorsEnabled(enabled) {
  if (!window.SijdaSensors) return;
  try {
    if (!window.SijdaSensors.setEnabled(enabled)) throw new Error("Sensor access unavailable");
  } catch (error) {
    console.error("Sajdah sensor control failed", error);
    sensorError = "Native sensors unavailable; camera-only tracking.";
  }
}

function getSensorData(time) {
  let sensors = {};
  if (window.SijdaSensors && !sensorError) {
    try {
      sensors = readNativeSensors(window.SijdaSensors);
    } catch (error) {
      console.error("Sajdah sensor read failed", error);
      sensorError = "Native sensors unavailable; camera-only tracking.";
    }
  }
  if (browserOrientation && time - browserOrientation.time >= 0 && time - browserOrientation.time <= 1000) {
    sensors.pitch ??= browserOrientation.pitch;
    sensors.roll ??= browserOrientation.roll;
  }
  if (browserMotion && time - browserMotion.time >= 0 && time - browserMotion.time <= 1000) {
    sensors.acceleration ??= browserMotion.acceleration;
    sensors.rotationRate ??= browserMotion.rotationRate;
  }
  latestSensors = sensors;
  devicePitch = sensors.pitch ?? null;
  deviceRoll = sensors.roll ?? null;
  orientation = sensorOrientation(sensors);
  return sensors;
}

function setScreenLight(enabled, autoActivated = false) {
  screenLight = enabled;
  document.body.classList.toggle("screen-light", enabled);
  lightButton.setAttribute("aria-pressed", String(enabled));
  lightButton.textContent = enabled ? "Turn screen light off" : "Turn screen light on";
  if (window.SijdaLighting) {
    try {
      const applied = window.SijdaLighting.setEnabled(enabled);
      if (!applied) {
        lightStatus.textContent = enabled
          ? "White screen enabled, but Android brightness could not be raised. Adjust brightness manually."
          : "Screen light off, but brightness restoration could not be confirmed. Adjust brightness manually.";
        return;
      }
    } catch (error) {
      console.error("Sijda window brightness failed", error);
      lightStatus.textContent = "Window brightness control failed. Adjust brightness manually.";
      return;
    }
  }
  lightStatus.textContent = enabled
    ? window.SijdaLighting
      ? `${autoActivated ? "Low room light detected — steady" : "Steady"} white screen enabled with temporary Android brightness. Limited range; stop restores brightness.`
      : `${autoActivated ? "Low room light detected — steady" : "Steady"} white screen enabled. This browser cannot raise display brightness; adjust it manually if comfortable.`
    : "Screen light off. This can help nearby, but cannot guarantee tracking in darkness. Uses extra battery.";
}

function sampleFrameLuminance(time, forcePerFrame = false) {
  if (lightingFailed) return null;
  const due1Hz = lastLightSample === null || time - lastLightSample >= 1000;
  if (!forcePerFrame && !due1Hz) return lastLuminance;
  try {
    lightContext ??= lightCanvas.getContext("2d", { willReadFrequently: true });
    if (!lightContext) throw new Error("Preview sampling is unavailable.");
    lightContext.drawImage(video, 0, 0, 32, 24);
    const pixels = lightContext.getImageData(0, 0, 32, 24).data;
    const lum = computeMeanLuminance(pixels);
    lastLuminance = lum;
    if (due1Hz) {
      lastLightSample = time;
      const condition = lightingMonitor.observe(pixels);
      if (calibrating && baselineCondition === null) {
        baselineCondition = condition;
      }
      if (condition === "dim" && !screenLight && !userToggledScreenLight &&
          getAutoScreenLight() && counter.sajdahs === 0 &&
          counter.phase !== "between" && counter.phase !== "exit" &&
          !poseEvidence.occludedSince) {
        setScreenLight(true, true);
      }
      if (lightingStatus) {
        lightingStatus.textContent = condition === "dim"
          ? "Low-light warning: the preview is mostly dark. Try the optional screen light or a room light. If tracking stays uncertain, use manual counting."
          : condition === "uneven"
            ? "Uneven-light warning: a bright background may hide your body. Turn toward a light or adjust placement."
            : "Preview lighting check only: no persistent dark-frame warning. This does not confirm your body is visible or counting is accurate.";
      }
    }
    return lum;
  } catch (error) {
    console.error("Sijda lighting check failed", error);
    lightingFailed = true;
    if (lightingStatus) {
      lightingStatus.textContent = "Lighting check unavailable. Inspect the preview yourself; no lighting quality is being assumed.";
    }
    return null;
  }
}

function recordTransition(time, posture) {
  firstObservation ??= time;
  const last = transitions.at(-1);
  if (!last || last.posture !== posture || last.phase !== counter.phase ||
      last.paused !== counter.paused || last.source !== (lastEvidence.source || "none")) {
    if (transitions.length < 500) transitions.push({
      elapsedMs: Math.round(time - firstObservation), posture, phase: counter.phase,
      paused: counter.paused, rakat: counter.rakats.length, sajdahs: counter.sajdahs,
      source: lastEvidence.source || "none",
    });
  }
}

function phaseLabelFor(phase) {
  if (phase === "bow") {
    return (calibration?.mode === "mat" || counter.matMode)
      ? "Mat tracking active. Waiting for ruku or sajdah."
      : "Standing detected. Waiting for ruku.";
  }
  if (phase === "secondSajdah") {
    return counter.observed?.jalsah
      ? "Sitting detected. Waiting for second sajdah."
      : "Release detected. Waiting for second sajdah; sitting is verified only when visible.";
  }
  return {
    standing: "Stand upright to begin the current rakat.",
    upright: "Ruku detected. Waiting for standing.",
    firstSajdah: "Waiting for first sajdah.",
    between: "First sajdah detected. Waiting for sitting or brightening.",
    exit: "Second sajdah detected. Waiting for sitting or standing.",
  }[phase] || "";
}

function status(message) {
  statusText = String(message);
  if ($("status")) $("status").textContent = statusText;
}

function pauseForInterruption(reason) {
  if (!counter.paused) interruptions++;
  counter.pause(reason);
}

function render() {
  $("totals").textContent = `${counter.rakats.length} / ${counter.target} estimated rakat · ${counter.sajdahs} sajdahs in current rakat`;
  $("history").replaceChildren(...counter.rakats.map((rakat, i) => {
    const entry = document.createElement("li");
    const missing = Object.entries(rakat.observed || {}).filter(([, seen]) => !seen).map(([phase]) => phase);
    entry.textContent = `Rakat ${i + 1}: ${rakat.sajdahs} sajdahs · ${
      rakat.quality === "sequence-observed" ? "full sequence observed (estimate)" :
        `pair-based estimate; unverified: ${missing.join(", ") || "phase details"}`}`;
    if (rakat.sources?.length) entry.textContent += ` · evidence: ${rakat.sources.join(", ")}`;
    return entry;
  }));
  const running = isSessionRunning();
  $("stop").disabled = !running && !starting;
  $("start").disabled = running || starting || counter.complete;
  $("target").disabled = running || starting || counter.rakats.length > 0 || counter.sajdahs > 0;
  $("placement").disabled = $("target").disabled;
  $("calibrate").disabled = !stream;
  $("resume").disabled = !running || !calibration || !counter.paused;
  $("undo").disabled = counter.rakats.length === 0;
  if ($("start-mat")) {
    $("start-mat").hidden = !stream || !calibrating;
  }
  lightButton.disabled = !stream;
  video.hidden = !stream;
  $("camera-placeholder").hidden = Boolean(stream);
  if ($("camera-placeholder") && sensorOnlySession) {
    $("camera-placeholder").textContent = RAKAT_STRINGS[currentLanguage].sensorPlaceholder;
  } else if ($("camera-placeholder") && !stream) {
    $("camera-placeholder").textContent = RAKAT_STRINGS[currentLanguage].cameraPlaceholder;
  }
  const activeSensors = sensorOnlySession ? ["hardware light/proximity"] : ["camera"];
  if (typeof latestSensors.proximity === "boolean") activeSensors.push("proximity");
  if (Number.isFinite(latestSensors.lux)) activeSensors.push(`light (${Math.round(latestSensors.lux)} lux; guidance only)`);
  if (orientation !== "unknown") activeSensors.push("orientation");
  if (Number.isFinite(latestSensors.acceleration)) activeSensors.push("accelerometer");
  if (Number.isFinite(latestSensors.rotationRate)) activeSensors.push("gyroscope");
  $("sensor-status").textContent = !running ? "Sensors off. Camera is required for counting."
    : `${sensorError || `Available: ${activeSensors.join(", ")}.`} Mode: ${calibration?.mode || "setup"}. Sensor-assisted v3.${
      Number.isFinite(latestSensors.lux) && latestSensors.lux < 10
        ? " Low ambient-light reading; inspect the preview or add room light." : ""}`;
  $("evidence-status").textContent = `Current evidence: ${lastEvidence.source}${
    lastEvidence.released ? " · release detected; sitting unverified" : ""}. Recognition filters: 200 ms raised posture, 400 ms sajdah; shorter movements may be missed.`;
  $("enable-motion").hidden = Boolean(window.SijdaSensors);
  $("enable-motion").disabled = !stream;
  $("session-state").textContent = counter.complete
    ? "Target reached. Review the estimates below and report whether they were right."
    : starting ? "Starting camera. Not tracking yet."
      : !running ? "Not tracking. Any estimates below are retained until you leave or start a new session."
        : calibrating ? "Setup in progress. Counting starts only after calibration."
          : counter.paused ? "Tracking paused. No new counts are being added."
            : "Tracking active. Counts below are estimates; review after your test.";

  // Live Testing HUD strip
  if ($("hud-posture")) $("hud-posture").textContent = lastEvidence.posture || "unknown";
  if ($("hud-phase")) $("hud-phase").textContent = counter.phase;
  if ($("hud-light")) {
    const lum = lastEvidence.luminance ?? lastLuminance;
    const base = lastEvidence.baseline;
    if (Number.isFinite(lum) && Number.isFinite(base) && base > 0) {
      $("hud-light").textContent = `${Math.round(lum)}/${Math.round(base)} (${Math.round((lum / base) * 100)}%)`;
    } else if (Number.isFinite(lum)) {
      $("hud-light").textContent = `${Math.round(lum)}`;
    } else {
      $("hud-light").textContent = "--";
    }
  }
  if ($("hud-sensor")) {
    const proxText = typeof latestSensors.proximity === "boolean"
      ? (latestSensors.proximity ? "NEAR" : "far")
      : "off";
    $("hud-sensor").textContent = `prox:${proxText} · src:${lastEvidence.source || "none"}`;
  }

  // Glanceable Hero Numeral, Misbaha Bead Loop & Phase Screen Tint (Mat-distance visibility)
  const cue = computePrayerCue({
    completedRakats: counter.rakats.length,
    currentSajdahs: counter.sajdahs,
    target: counter.target,
    phase: counter.phase,
    active: running && !calibrating,
    paused: counter.paused,
    complete: counter.complete,
  });
  if ($("hero-rakat-num")) $("hero-rakat-num").textContent = `${counter.rakats.length} / ${counter.target}`;
  if ($("prayer-timer")) {
    const activeMs = cameraStartedAt === null ? lastElapsedMs : Math.max(lastElapsedMs, performance.now() - cameraStartedAt);
    $("prayer-timer").textContent = formatElapsed(activeMs);
  }
  if ($("cue-banner")) $("cue-banner").textContent = cue.headline;
  const stageCard = $("stage-card");
  if (stageCard?.classList) {
    stageCard.classList.toggle("stage-sajdah", cue.tone === "sajdah");
    stageCard.classList.toggle("stage-tashahhud", cue.tone === "tashahhud");
    stageCard.classList.toggle("stage-stand", cue.tone === "stand");
    stageCard.classList.toggle("stage-complete", cue.tone === "complete");
  }
  const misbahaTrack = $("misbaha-track");
  if (misbahaTrack && typeof misbahaTrack.replaceChildren === "function" && typeof document?.createElement === "function") {
    const groups = [];
    for (let r = 0; r < counter.target; r++) {
      const group = document.createElement("div");
      const rakatDone = r < counter.rakats.length;
      const isCurrent = r === counter.rakats.length;
      const filledCount = rakatDone ? 2 : isCurrent ? counter.sajdahs : 0;
      const hasTashahhud = (r + 1 === 2) || (r + 1 === counter.target);
      group.className = `misbaha-group${hasTashahhud ? " has-tashahhud" : ""}`;
      for (let s = 0; s < 2; s++) {
        const bead = document.createElement("span");
        const filled = s < filledCount;
        const activeBead = isCurrent && !counter.complete && s === counter.sajdahs;
        bead.className = `misbaha-bead${filled ? " filled" : ""}${activeBead ? " next" : ""}`;
        bead.title = `Rakat ${r + 1}, Sajdah ${s + 1}`;
        group.appendChild?.(bead);
      }
      groups.push(group);
    }
    misbahaTrack.replaceChildren(...groups);
  }
  if ($("sensitivity")) $("sensitivity").disabled = $("target").disabled;
  if ($("mat-engine")) $("mat-engine").disabled = $("target").disabled || $("placement")?.value !== "mat";
  if ($("audio-cues")) {
    $("audio-cues").textContent = audioCuesEnabled ? "Chime: On" : "Chime: Off";
    $("audio-cues").setAttribute("aria-pressed", String(audioCuesEnabled));
  }
  if ($("focus-mode")) {
    $("focus-mode").textContent = focusMode
      ? RAKAT_STRINGS[currentLanguage].focusExit
      : RAKAT_STRINGS[currentLanguage].focus;
    $("focus-mode").setAttribute("aria-pressed", String(focusMode));
  }
  if ($("night-theme")) {
    $("night-theme").textContent = nightTheme
      ? RAKAT_STRINGS[currentLanguage].day
      : RAKAT_STRINGS[currentLanguage].night;
    $("night-theme").setAttribute("aria-pressed", String(nightTheme));
  }
  document.body?.classList?.toggle("focus-active", focusMode);
  document.body?.classList?.toggle("night-theme", nightTheme);

  if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
    const badges = document.querySelectorAll(".flow-badge");
    const phaseIndex = {
      standing: 0, bow: 1, upright: 2, firstSajdah: 3,
      between: 4, secondSajdah: 5, exit: 4,
    }[counter.phase] ?? 0;
    badges.forEach((b, i) => b.classList.toggle("active", i === phaseIndex));
    document.querySelectorAll(".prayer-preset").forEach(btn => {
      const presetTarget = Number(btn.getAttribute("data-target"));
      btn.classList.toggle("active", presetTarget === Number($("target")?.value));
      btn.disabled = $("target").disabled;
    });
  }
}

function stop(message = "Camera stopped. Review your estimates before continuing.") {
  if (cameraStartedAt !== null) {
    lastElapsedMs = Math.max(0, performance.now() - cameraStartedAt);
  }
  status(message);
  lastSessionDiagnostics = feedbackTrackingSnapshot();
  stopRecording();
  setScreenLight(false);
  setSensorsEnabled(false);
  latestSensors = {};
  browserOrientation = browserMotion = null;
  calibrationPitch = calibrationRoll = null;
  resetEvidence();
  lightingStatus.textContent = "Lighting check off. Camera frames are sampled only on-device while tracking.";
  generation++;
  starting = false;
  cancelAnimationFrame(frame);
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  sensorOnlySession = false;
  video.srcObject = null;
  if (detector) detector.close();
  detector = null;
  calibration = null;
  calibrating = false;
  counter.pause("Camera stopped. Restart the current rakat after calibration.");
  cameraStartedAt = null;
  render();
}

async function start() {
  if (starting || isSessionRunning() || counter.complete) return;
  const isMatPlacement = $("placement")?.value === "mat";
  const engine = getMatEngineMode();
  if (isMatPlacement && engine === "sensors" && window.SijdaSensors) {
    sensorError = "";
    setSensorsEnabled(true);
    if (!sensorError) {
      sensorOnlySession = true;
      cameraStartedAt ??= performance.now();
      userToggledScreenLight = false;
      lastInference = 0;
      lastLightSample = null;
      lastLuminance = null;
      getSensorData(cameraStartedAt);
      activateMatTracking("Hardware light & proximity tracking active (no camera used).");
      render();
      frame = requestAnimationFrame(loop);
      return;
    }
    sensorError = "Hardware sensors unavailable; falling back to Fast Camera Shadow mode.";
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    status("Camera unavailable. Open Sajdah over HTTPS in a camera-enabled browser. Manual counting remains available.");
    return;
  }
  starting = true;
  const token = ++generation;
  render();
  const fastShadowMode = isMatPlacement && (engine === "fast" || (engine === "sensors" && !window.SijdaSensors));
  status(fastShadowMode
    ? "Requesting the front camera for Fast Shadow / IR mat tracking..."
    : "Loading the on-device pose model and requesting the front camera...");
  try {
    if (fastShadowMode) {
      detector = { detectForVideo: () => ({ landmarks: [] }), close() {} };
    } else {
      const minConfidence = isMatPlacement ? 0.45 : 0.65;
      const { FilesetResolver, PoseLandmarker } = await import("../vendor/mediapipe/vision_bundle.mjs");
      if (token !== generation) return;
      const files = await FilesetResolver.forVisionTasks("../vendor/mediapipe/wasm");
      if (token !== generation) return;
      const loaded = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "../vendor/mediapipe/pose_landmarker_lite.task", delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 2,
        minPoseDetectionConfidence: minConfidence,
        minPosePresenceConfidence: minConfidence,
        minTrackingConfidence: minConfidence,
      });
      if (token !== generation) { loaded.close(); return; }
      detector = loaded;
    }
    const acquired = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    if (token !== generation) { acquired.getTracks().forEach(track => track.stop()); return; }
    stream = acquired;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener("ended", () => {
        if (token === generation) {
          pauseForInterruption("Camera stream ended. Review estimates and enable camera again.");
          stop("Camera stream ended. Review estimates and enable camera again.");
        }
      });
    }
    video.srcObject = stream;
    await video.play();
    if (token !== generation) return;
    cameraStartedAt ??= performance.now();
    sensorError = "";
    userToggledScreenLight = false;
    setSensorsEnabled(true);
    getSensorData(cameraStartedAt);
    startRecording(stream);
    starting = false;
    lastVideoTime = -1;
    lastInference = 0;
    frameWaitSince = null;
    lastLightSample = null;
    lastLuminance = null;
    lightingFailed = false;
    lightingMonitor = new LightingMonitor();
    if (isMatPlacement) {
      activateMatTracking("Floor mat tracking active. Pray naturally — tracking starts now.");
    } else {
      beginCalibration();
    }
    render();
    frame = requestAnimationFrame(loop);
  } catch (error) {
    if (token === generation) {
      console.error("Sijda camera startup failed", error);
      stop(`Camera/model could not start: ${error.message}. Check camera permission, browser support and model loading; use manual counting if unavailable.`);
    }
  }
}

function activateMatTracking(message = "Floor mat tracking active. Pray naturally — tracking starts now.") {
  calibration = { ...DEFAULT_MAT_CALIBRATION, matAutoStart: true };
  // Anchor phone angle only after the user finishes setting it down on the mat.
  calibrationPitch = null;
  calibrationRoll = null;
  calibrating = false;
  calibrationSince = null;
  baseline = null;
  matStartedAt = performance.now();
  motionFilter.reset();
  poseEvidence.reset();
  counter.beginMatMode();
  previousRakatCount = counter.rakats.length;
  previousSajdahCount = counter.rakats.length * 2 + counter.sajdahs;
  status(message);
}

function beginCalibration() {
  calibration = null;
  baseline = null;
  calibrationSince = null;
  calibrating = true;
  motionFilter.reset();
  restartCurrentTracking();
  calibMultipleFrames = multipleFrames = multipleClearFrames = 0;
  if ($("placement")?.value === "mat") {
    status("Setup: one person must be visible and upright, or tap 'Start on Mat' for floor-mat tracking.");
  } else {
    status("Stand upright in the camera view and keep the phone still for 1.5 seconds. Flat-mat mode can use an upper-body view.");
  }
}

function startMatTracking() {
  if (!stream || !calibrating) return;
  activateMatTracking("Floor mat tracking active. Pray naturally — tracking starts now.");
  render();
}

function loop(time) {
  if (!sensorOnlySession && (!stream || !detector)) return;
  try {
    frameWaitSince ??= time;
    if (!sensorOnlySession && time - (lastInference || frameWaitSince) > 1500) {
      if (calibrating) {
        calibrationSince = null;
        baseline = null;
        status("Camera frames stopped. Calibration is on hold. Check the preview or restart the camera.");
      } else if (!counter.paused) {
        resetEvidence();
        pauseForInterruption("Camera frames stopped. Restart the current rakat after checking the preview.");
        status(counter.reason);
        render();
      }
    }
    const sensorDue = sensorOnlySession && time - lastInference >= 100;
    const cameraDue = !sensorOnlySession && video.readyState >= 2 && video.currentTime !== lastVideoTime && time - lastInference >= 100;
    if (sensorDue || cameraDue) {
      if (cameraDue) lastVideoTime = video.currentTime;
      lastInference = time;
      const isMatActive = calibration?.mode === "mat" || $("placement")?.value === "mat";
      const sensorData = getSensorData(time);
      const luminance = sensorOnlySession
        ? (Number.isFinite(sensorData.lux) ? Math.min(255, Math.max(0, sensorData.lux * 2)) : null)
        : sampleFrameLuminance(time, isMatActive);
      if (luminance !== null && sensorOnlySession) lastLuminance = luminance;
      const result = sensorOnlySession ? { landmarks: [] } : detector.detectForVideo(video, time);
      const { pose: points, isMultiple } = selectPrimaryPose(result.landmarks, { matMode: isMatActive });
      if (!sensorOnlySession) {
        cameraFrames++;
        lastPoseCount = Array.isArray(result.landmarks) ? result.landmarks.length : 0;
        if (points) poseFrames++;
        else noPoseFrames++;
      }
      const inMatStartupSettle = Boolean(calibration?.matAutoStart) && (time - matStartedAt < 2000);
      if (inMatStartupSettle) {
        // Re-anchor flat orientation while user sets the phone onto the mat after tapping Start.
        motionFilter.reset();
        if (Number.isFinite(devicePitch)) calibrationPitch = devicePitch;
        if (Number.isFinite(deviceRoll)) calibrationRoll = deviceRoll;
      } else if (calibration && !calibrating) {
        if (calibrationPitch === null && Number.isFinite(devicePitch)) calibrationPitch = devicePitch;
        if (calibrationRoll === null && Number.isFinite(deviceRoll)) calibrationRoll = deviceRoll;
      }
      const angleLimit = isMatActive ? 22 : 15;
      const changedAngle = !inMatStartupSettle && calibration && Number.isFinite(calibrationPitch) && Number.isFinite(devicePitch) &&
        (Math.abs(devicePitch - calibrationPitch) > angleLimit ||
          (Number.isFinite(deviceRoll) && Number.isFinite(calibrationRoll) && Math.abs(deviceRoll - calibrationRoll) > angleLimit));
      if (!inMatStartupSettle && motionFilter.isSustainedMotion(sensorData, changedAngle, time)) {
        resetEvidence();
        calibrationSince = null;
        baseline = null;
        motionClearFrames = 0;
        if (!calibrating) {
          calibration = null;
          pauseForInterruption("Phone moved. Recalibrate before continuing; completed estimates are kept.");
        }
        unknownFrames++;
        status(calibrating ? "Keep the phone still. Standing calibration restarted." : counter.reason);
        recordTransition(time, "unknown");
        render();
        frame = requestAnimationFrame(loop);
        return;
      }
      if (calibrating) {
        calibrationFrames++;
        if (isMultiple) {
          multiplePersonFrames++;
          calibMultipleFrames++;
          calibrationSince = null;
          baseline = null;
          if (calibMultipleFrames >= 8) {
            status("Setup: one person must be visible. Multiple people detected. Only one person should be in camera view.");
          }
          recordTransition(time, "unknown");
          render();
          frame = requestAnimationFrame(loop);
          return;
        } else {
          calibMultipleFrames = 0;
        }

        // If in mat mode and user is already prostrating, auto-activate floor tracking
        if (($("placement").value === "mat" || orientation === "flat") && points) {
          const poseNow = classifyPose(points, DEFAULT_MAT_CALIBRATION);
          if (poseNow === "sajdah") {
            calibration = { ...DEFAULT_MAT_CALIBRATION };
            calibrationPitch = devicePitch;
            calibrationRoll = deviceRoll;
            calibrating = false;
            counter.hasStood = true;
            status("Floor mat tracking active. Prostration detected.");
            render();
          }
        }

        if (calibrating) {
          const sample = standingCalibration(points, {
            allowAdaptive: true, orientation, mode: $("placement").value === "mat" ? "mat" : undefined,
          });
          if (!sample) {
            if (points) calibrationNotUprightFrames++;
            else calibrationNoPoseFrames++;
          }
          const stable = sample && (!baseline ||
            (sample.mode === baseline.mode &&
             (!Number.isFinite(sample.hipY) || Math.abs(sample.hipY - baseline.hipY) < 0.08) &&
             Math.abs(sample.headY - baseline.headY) < 0.08));
          if (!stable) {
            if (sample) calibrationUnstableFrames++;
            calibrationSince = null;
            baseline = null;
            let guidance = "";
            const diag = diagnosePlacement({
              points,
              numPoses: result.landmarks.length,
              lightingCondition: lightingMonitor.condition,
              orientation,
              pitch: devicePitch,
              timeSinceLastDetection: time - lastPoseTime,
            });
            if (diag) guidance = ` Fix: ${diag.fix}`;
            const matTip = ($("placement").value === "mat" || orientation === "flat") ? " Tap 'Start on Mat' for floor-mat tracking." : "";
            status(`Setup: one person must be visible and upright. Keep head and shoulders in view; adjust distance, camera tilt or lighting.${matTip}${guidance}`);
          } else {
            calibrationPoseFrames++;
            if (calibrationSince === null) { calibrationSince = time; baseline = sample; }
            status("Standing visible. Hold still for calibration...");
            if (time - calibrationSince >= 1500) {
              calibration = baseline;
              calibrationPitch = devicePitch;
              calibrationRoll = deviceRoll;
              calibrating = false;
              status("Calibrated. Stand upright to begin tracking.");
              render();
            }
          }
          render();
        }
      } else if (counter.paused && !counter.complete &&
                 counter.reason === "Phone moved. Recalibrate before continuing; completed estimates are kept." &&
                 $("placement")?.value === "mat") {
        // Auto-resume Mat tracking in-place once the phone stays still again for >= 1.0s
        if (!motionFilter.isSustainedMotion(sensorData, false, time)) {
          motionClearFrames++;
          if (motionClearFrames >= 10) {
            motionClearFrames = 0;
            motionFilter.reset();
            calibration = { ...DEFAULT_MAT_CALIBRATION, matAutoStart: true };
            calibrationPitch = devicePitch;
            calibrationRoll = deviceRoll;
            counter.paused = false;
            counter.reason = "";
            status("Phone settled. Mat tracking resumed; progress kept.");
            render();
          }
        } else {
          motionClearFrames = 0;
        }
        recordTransition(time, "unknown");
      } else if (counter.paused && !counter.complete &&
                 counter.reason === "Multiple people detected. Only one person should be in camera view." &&
                 calibration) {
        if (isMultiple) multiplePersonFrames++;
        if (!isMultiple && points) {
          multipleClearFrames++;
          if (multipleClearFrames >= 20) {
            multipleClearFrames = 0;
            multipleFrames = 0;
            restartCurrentTracking();
            status("Single person visible. Current partial rakat cleared; stand to restart. Completed estimates kept.");
            render();
          }
        } else {
          multipleClearFrames = 0;
        }
        recordTransition(time, "unknown");
      } else if (!counter.paused && !counter.complete) {
        if (isMultiple) {
          multiplePersonFrames++;
          const threshold = (calibration?.mode === "mat" || counter.phase === "firstSajdah" ||
            counter.phase === "between" || counter.phase === "secondSajdah" || counter.phase === "exit") ? 15 : 8;
          multipleFrames++;
          multipleClearFrames = 0;
          if (multipleFrames >= threshold) {
            pauseForInterruption("Multiple people detected. Only one person should be in camera view.");
            status(counter.reason);
            resetEvidence();
          } else if (calibration?.mode !== "mat" || multipleFrames >= 4) {
            unknownFrames++;
            counter.observe("unknown", time);
            resetEvidence();
          } else {
            unknownFrames++;
          }
          recordTransition(time, "unknown");
          render();
          frame = requestAnimationFrame(loop);
          return;
        } else {
          multipleFrames = 0;
        }
        if (points) lastPoseTime = time;
        const settled = calibration?.mode === "mat" ? (time - matStartedAt >= 2000) : true;
        lastEvidence = poseEvidence.observe(points, calibration, {
          ...sensorData,
          luminance,
          settled,
          sensitivity: getSensitivityMode(),
        }, time);
        const { posture } = lastEvidence;
        if (posture === "unknown") {
          unknownFrames++;
          if (points) unclassifiedPoseFrames++;
        } else {
          classifiedFrames++;
        }
        const wasPaused = counter.paused;
        counter.observe(posture, time, lastEvidence);
        if (!wasPaused && counter.paused) interruptions++;
        recordTransition(time, posture);

        // Audio chime & haptic cues on Sajdah, Tashahhud, and Rakat completion
        const currentSajdahs = counter.rakats.length * 2 + counter.sajdahs;
        const currentRakats = counter.rakats.length;
        if (currentRakats > previousRakatCount) {
          triggerCueFeedback(counter.complete ? "complete" : "light");
          previousRakatCount = currentRakats;
          previousSajdahCount = currentSajdahs;
        } else if (currentSajdahs > previousSajdahCount) {
          if (counter.sajdahs === 2) {
            const activeRakat = currentRakats + 1;
            const isTashahhud = activeRakat === 2 || activeRakat === counter.target;
            triggerCueFeedback(isTashahhud ? "tashahhud" : "stand");
          } else {
            triggerCueFeedback("sajdah");
          }
          previousSajdahCount = currentSajdahs;
        }
        let guidance = "";
        const isProstrating = posture === "sajdah" || counter.phase === "firstSajdah" ||
          counter.phase === "between" || counter.phase === "secondSajdah";
        if (counter.paused || (posture === "unknown" && !isProstrating && !counter.matMode) ||
            (!counter.matMode && time - lastPoseTime > 1500)) {
          const diag = diagnosePlacement({
            points,
            numPoses: result.landmarks.length,
            lightingCondition: lightingMonitor.condition,
            orientation,
            pitch: devicePitch,
            timeSinceLastDetection: time - lastPoseTime,
            calibration,
            isProstrating,
          });
          if (diag) guidance = ` Fix: ${diag.fix}`;
        }
        status(counter.paused ? `${counter.reason}${guidance}` :
          counter.complete ? "Session target reached. Stop camera and review estimates." :
          posture === "unknown" ? (lastEvidence.released
            ? `${lastEvidence.source === "occlusion" ? "Brightening" : "Proximity"} release detected; sitting posture unverified.`
            : counter.matMode ? phaseLabelFor(counter.phase)
              : `Tracking uncertain. No posture is being assumed.${guidance}`) :
          phaseLabelFor(counter.phase));
        render();
        if (counter.complete) {
          stop("Session target reached. Camera stopped. Review each rakat estimate.");
          return;
        }
      }
    }
    frame = requestAnimationFrame(loop);
  } catch (error) {
    console.error("Sijda pose inference failed", error);
    stop(`Tracking failed: ${error.message}. Estimates retained for review; no count inferred.`);
  }
}

$("start").addEventListener("click", () => {
  getAudioContext();
  return start();
});
$("start-mat")?.addEventListener("click", startMatTracking);
$("audio-cues")?.addEventListener("click", () => {
  audioCuesEnabled = !audioCuesEnabled;
  savePreferences();
  if (audioCuesEnabled) triggerCueFeedback("stand");
  render();
});
$("focus-mode")?.addEventListener("click", () => {
  focusMode = !focusMode;
  render();
});
$("night-theme")?.addEventListener("click", () => {
  nightTheme = !nightTheme;
  savePreferences();
  render();
});
$("placement")?.addEventListener("change", () => {
  savePreferences();
  applyLanguage(currentLanguage);
  render();
});
$("sensitivity")?.addEventListener("change", () => {
  savePreferences();
  render();
});
$("mat-engine")?.addEventListener("change", () => {
  savePreferences();
  applyLanguage(currentLanguage);
  render();
});
$("lang-select")?.addEventListener("change", () => {
  applyLanguage($("lang-select").value);
  savePreferences();
  render();
});
if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
  document.querySelectorAll(".prayer-preset").forEach(btn => {
    btn.addEventListener("click", () => {
      if (stream || starting || counter.rakats.length > 0 || counter.sajdahs > 0) return;
      const targetVal = Number(btn.getAttribute("data-target"));
      if ([2, 3, 4].includes(targetVal) && $("target")) {
        $("target").value = String(targetVal);
        counter = new RakatCounter(targetVal, { adaptive: true });
        savePreferences();
        render();
      }
    });
  });
}
$("auto-screen-light")?.addEventListener("change", () => {
  savePreferences();
  render();
});
lightButton.addEventListener("click", () => {
  if (stream) {
    userToggledScreenLight = true;
    setScreenLight(!screenLight);
  }
});
$("stop").addEventListener("click", () => stop());
$("calibrate").addEventListener("click", () => {
  if (!confirm("Recalibrate and clear partial detections for the current rakat? Completed estimates are kept.")) return;
  beginCalibration();
  render();
});
$("resume").addEventListener("click", () => {
  restartCurrentTracking();
  status(counter.matMode
    ? "Partial detections cleared. Mat tracking resumed."
    : "Partial detections cleared. Stand upright to restart the current rakat.");
  render();
});
$("undo").addEventListener("click", () => {
  if (!confirm("Remove the last estimated rakat and clear current partial detections?")) return;
  counter.undoRakat();
  if (stream) {
    if ($("placement")?.value === "mat") {
      activateMatTracking("Last estimate removed. Mat tracking resumed.");
    } else {
      beginCalibration();
      status("Last estimate removed. Calibrate standing before continuing.");
    }
  } else {
    status("Last estimate removed.");
  }
  render();
});
$("reset").addEventListener("click", () => {
  if (!confirm("Clear this automatic session? Manual and qaza counts will not change.")) return;
  stop();
  counter = new RakatCounter(Number($("target").value), { adaptive: true });
  previousRakatCount = previousSajdahCount = 0;
  sessionId = crypto.randomUUID();
  interruptions = 0;
  transitions.length = 0;
  firstObservation = null;
  lastLuminance = null;
  lastElapsedMs = 0;
  matStartedAt = 0;
  resetFeedbackDiagnostics();
  status("New session. Enable the front camera when ready.");
  render();

});
$("target").addEventListener("change", () => {
  counter = new RakatCounter(Number($("target").value), { adaptive: true });
  savePreferences();
  render();
});
$("enable-motion").addEventListener("click", async () => {
  try {
    const apis = [window.DeviceOrientationEvent, window.DeviceMotionEvent].filter(Boolean);
    if (!apis.length) {
      $("motion-status").textContent = "Motion sensors are not supported here. Camera-only tracking remains available.";
      return;
    }
    const permissions = await Promise.all(apis.map(sensor =>
      typeof sensor.requestPermission === "function" ? sensor.requestPermission() : "granted"));
    if (permissions.some(permission => permission !== "granted")) throw new Error("Motion permission denied");
    $("motion-status").textContent = "Motion access requested. Availability is shown above when readings arrive; camera tracking continues without it.";
  } catch (error) {
    console.error("Sajdah motion permission failed", error);
    $("motion-status").textContent = `${error.message}. Camera-only tracking remains available.`;
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && (isSessionRunning() || starting)) {
    pauseForInterruption("Page hidden: camera stopped. Recalibrate before continuing.");
    stop("Page hidden: camera stopped. Recalibrate before continuing.");
  }
});
window.addEventListener("pagehide", () => {
  if (isSessionRunning() || starting) pauseForInterruption("Page closed: camera stopped.");
  stop();
});
window.addEventListener("message", event => {
  if (event.origin === location.origin && event.source === window.parent &&
      event.data === "sijda-stop-camera") stop("Camera stopped after leaving the rakat screen.");
});
window.addEventListener("resize", () => {
  if (stream && !calibrating && calibration?.mode !== "mat") {
    pauseForInterruption("View changed. Recalibrate before continuing.");
    calibration = null;
    status(counter.reason);
    render();
  }
});

export function openReviewPanel() {
  focusMode = false;
  document.body?.classList?.toggle("focus-active", false);
  const section = $("feedback-section");
  if (section) {
    section.hidden = false;
    section.open = true;
    const summaryEl = typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(".session-summary") : null;
    if (section.style) {
      section.style.scrollMarginTop = `${(summaryEl?.offsetHeight || 0) + 12}px`;
    }
  }
  const comp = $("review-comparison");
  if (comp) {
    comp.textContent = `Sajdah detected: ${counter.rakats.length} rakat(s) and ${counter.sajdahs} partial sajdah(s).`;
  }
  const timelineEl = $("timeline-log");
  const countEl = $("timeline-count");
  if (timelineEl) {
    if (transitions.length === 0) {
      timelineEl.textContent = "No posture transitions recorded yet.";
    } else {
      timelineEl.textContent = transitions.map(t =>
        `+${(t.elapsedMs / 1000).toFixed(1)}s: ${t.posture.padEnd(8)} [${(t.source || "none").padEnd(9)}] (phase: ${t.phase.padEnd(12)}, rakat: ${t.rakat}, sajdahs: ${t.sajdahs})`
      ).join("\n");
    }
  }
  if (countEl) countEl.textContent = String(transitions.length);
  if (section && typeof section.scrollIntoView === "function") {
    section.scrollIntoView({ behavior: "smooth" });
  }
}

const doneReviewBtn = $("done-review");
if (doneReviewBtn) {
  doneReviewBtn.addEventListener("click", () => {
    if (isSessionRunning() || starting) stop("Session finished for review. Check your test results below.");
    openReviewPanel();
  });
}

const recordCheckbox = $("record-test-video");
if (recordCheckbox) {
  recordCheckbox.addEventListener("change", () => {
    if (!recordCheckbox.checked) {
      stopRecording(true);
    } else if (stream) {
      startRecording(stream);
    } else {
      $("recording-status").textContent = "Recording will start when the camera starts. The clip stays on this device and is never uploaded.";
    }
  });
}

loadPreferences();
if ($("target")?.value && [2, 3, 4].includes(Number($("target").value))) {
  counter = new RakatCounter(Number($("target").value), { adaptive: true });
}
render();
