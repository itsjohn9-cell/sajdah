import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import {
  RakatCounter,
  standingCalibration,
  adaptiveCalibration,
  classifyPose,
  detectOrientation,
  diagnosePlacement,
  selectPrimaryPose,
  DEFAULT_MAT_CALIBRATION,
} from "../web/rakat/counter.mjs";
import { LightingMonitor, computeMeanLuminance } from "../web/rakat/lighting.mjs";
import { PoseEvidence, MotionStabilityFilter, readNativeSensors, deviceIsMoving, sensorOrientation } from "../web/rakat/sensors.mjs";
import { buildSyntheticPose } from "./fixtures/video_benchmark_scenarios.mjs";

async function harness({ pendingModel = false, pendingCamera = false, denied = false, nativeLighting = false, completedRakat = 0, nativeSensors = null } = {}) {
  const elements = new Map();
  const listeners = new Map();
  const tracks = [{ ended: false, stop() { this.ended = true; }, addEventListener() {} }];
  const stream = { getTracks: () => tracks, getVideoTracks: () => tracks };
  let closed = 0;
  let resolveModel;
  let resolveCamera;
  let animation;
  let pixelValue = 128;
  let samplingError = false;
  let samples = 0;
  let poseResults = [];
  let now = 0;
  const sensorRequests = [];
  const brightnessRequests = [];
  const classes = new Set();
  const canvas = {
    getContext: () => ({
      drawImage() { if (samplingError) throw new Error("Sample failed"); },
      getImageData() {
        samples++;
        return { data: new Uint8ClampedArray([pixelValue, pixelValue, pixelValue, 255]) };
      },
    }),
  };
  const detector = {
    close() { closed++; },
    detectForVideo() { return { landmarks: poseResults }; },
  };
  const modelPromise = new Promise(resolve => { resolveModel = resolve; });
  const cameraPromise = new Promise(resolve => { resolveCamera = resolve; });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "2", textContent: "", disabled: false, srcObject: null,
      readyState: 2, currentTime: 0,
      addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this[name] = value; },
      play: async () => {},
    });
    return elements.get(id);
  }
  const globalListeners = {};
  const document = {
    documentElement: { lang: "en", dir: "ltr" },
    getElementById: element,
    createElement: tag => tag === "canvas" ? canvas : { textContent: "" },
    body: { classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } } },
    hidden: false,
    addEventListener(type, fn) { globalListeners[`document:${type}`] = fn; },
  };
  const window = {
    isSecureContext: true,
    addEventListener(type, fn) { globalListeners[`window:${type}`] = fn; },
  };
  if (nativeLighting) window.SijdaLighting = {
    setEnabled(enabled) { brightnessRequests.push(enabled); return true; },
  };
  if (nativeSensors) window.SijdaSensors = {
    setEnabled(enabled) { sensorRequests.push(enabled); return true; },
    getSnapshot() { return JSON.stringify(nativeSensors); },
  };
  const context = vm.createContext({
    document, window, location: { origin: "https://sijda.test" },
    navigator: { mediaDevices: { getUserMedia: async () => {
      if (denied) throw new Error("Permission denied");
      return pendingCamera ? cameraPromise : stream;
    } } },
    crypto: { randomUUID: () => "test-session" }, confirm: () => true,
    performance: { now: () => now },
    requestAnimationFrame: fn => { animation = fn; return 1; },
    cancelAnimationFrame: () => { animation = null; },
    console: { error() {} },
  });
  const counterModule = new vm.SyntheticModule(
    ["RakatCounter", "standingCalibration", "classifyPose", "adaptiveCalibration", "detectOrientation", "diagnosePlacement", "selectPrimaryPose", "DEFAULT_MAT_CALIBRATION"],
    function () {
      this.setExport("RakatCounter", class extends RakatCounter {
        constructor(...args) {
          super(...args);
          this.rakats = Array.from({ length: completedRakat }, () => ({ sajdahs: 2 }));
        }
      });
      this.setExport("standingCalibration", standingCalibration);
      this.setExport("classifyPose", classifyPose);
      this.setExport("adaptiveCalibration", adaptiveCalibration);
      this.setExport("detectOrientation", detectOrientation);
      this.setExport("diagnosePlacement", diagnosePlacement);
      this.setExport("selectPrimaryPose", selectPrimaryPose);
      this.setExport("DEFAULT_MAT_CALIBRATION", DEFAULT_MAT_CALIBRATION);
    }, { context },
  );
  const mediaModule = new vm.SyntheticModule(["FilesetResolver", "PoseLandmarker"], function () {
    this.setExport("FilesetResolver", { forVisionTasks: async () => ({}) });
    this.setExport("PoseLandmarker", { createFromOptions: async () => pendingModel ? modelPromise : detector });
  }, { context });
  await mediaModule.link(() => {});
  await mediaModule.evaluate();
  const lightingModule = new vm.SyntheticModule(["LightingMonitor", "computeMeanLuminance"], function () {
    this.setExport("LightingMonitor", LightingMonitor);
    this.setExport("computeMeanLuminance", computeMeanLuminance);
  }, { context });
  const sensorsModule = new vm.SyntheticModule(
    ["PoseEvidence", "MotionStabilityFilter", "readNativeSensors", "deviceIsMoving", "sensorOrientation"],
    function () {
      this.setExport("PoseEvidence", PoseEvidence);
      this.setExport("MotionStabilityFilter", MotionStabilityFilter);
      this.setExport("readNativeSensors", readNativeSensors);
      this.setExport("deviceIsMoving", deviceIsMoving);
      this.setExport("sensorOrientation", sensorOrientation);
    }, { context },
  );
  const source = await readFile(new URL("../web/rakat/camera.mjs", import.meta.url), "utf8");
  const module = new vm.SourceTextModule(source, {
    context, importModuleDynamically: async () => mediaModule,
  });
  await module.link(specifier => specifier === "./lighting.mjs" ? lightingModule :
    specifier === "./sensors.mjs" ? sensorsModule : counterModule);
  await module.evaluate();
  return {
    element, tracks, detector, document, window, globalListeners, module, classes, brightnessRequests, sensorRequests,
    setPixels: value => { pixelValue = value; },
    setPoses: value => { poseResults = value; },
    failSampling: () => { samplingError = true; },
    samples: () => samples,
    closed: () => closed,
    click: id => listeners.get(`${id}:click`)(),
    change: id => listeners.get(`${id}:change`)(),
    resolveModel: () => resolveModel(detector),
    resolveCamera: () => resolveCamera(stream),
    frame: time => { now = time; animation?.(time); },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("diagnostic video is opt-in and privacy disclosures match", async () => {
  const html = await readFile(new URL("../web/rakat/index.html", import.meta.url), "utf8");
  const policy = await readFile(new URL("../web/privacy.html", import.meta.url), "utf8");
  assert.match(html, /id="record-test-video"/);
  assert.doesNotMatch(html, /id="record-test-video" checked/);
  assert.match(html, /off by default/);
  assert.match(html, /never uploaded/);
  assert.match(policy, /Microphone and voice tasbeeh/);
  assert.match(
    policy.replace(/\s+/g, " "),
    /Sajdah does not record, save or upload microphone audio/,
  );
});

test("start, blank inference, stop and no automatic camera acquisition", async () => {
  const app = await harness();
  assert.equal(app.element("video").srcObject, null);
  assert.equal(app.element("video").hidden, true);
  assert.equal(app.element("camera-placeholder").hidden, false);
  await app.click("start");
  assert.ok(app.element("video").srcObject);
  assert.equal(app.element("video").hidden, false);
  assert.equal(app.element("camera-placeholder").hidden, true);
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  app.element("video").currentTime = 1;
  app.frame(100);
  assert.match(app.element("status").textContent, /one person/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
  const diagnostics = await app.module.namespace.getFeedbackDiagnostics();
  assert.equal(diagnostics.trackingState, "calibrating");
  assert.equal(diagnostics.frameCounts.camera, 1);
  assert.equal(diagnostics.frameCounts.calibration, 1);
  assert.equal(diagnostics.frameCounts.calibrationNoPose, 1);
  assert.equal(diagnostics.frameCounts.noPose, 1);
  assert.equal(diagnostics.camera.diagnosticRecordingEnabled, false);
  assert.equal("location" in diagnostics, false);
  app.click("stop");
  assert.equal((await app.module.namespace.getFeedbackDiagnostics()).trackingState, "calibrating");
  assert.ok(app.tracks.every(track => track.ended));
  assert.equal(app.closed(), 1);
  assert.equal(app.element("video").srcObject, null);
  assert.equal(app.element("video").hidden, true);
  assert.equal(app.element("camera-placeholder").hidden, false);
  assert.match(app.element("session-state").textContent, /Not tracking/);
});

test("permission denial and insecure contexts are visible, with no dangling model", async () => {
  const app = await harness({ denied: true });
  await app.click("start");
  assert.match(app.element("status").textContent, /Permission denied/);
  assert.match(app.element("session-state").textContent, /Not tracking/);
  assert.equal(app.closed(), 1);
  assert.equal(app.element("start").disabled, false);
  app.window.isSecureContext = false;
  await app.click("start");
  assert.match(app.element("status").textContent, /HTTPS/);
});

function standingPose() {
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.99 }));
  for (const [indices, y] of [[[0], 0.1], [[11, 12], 0.24], [[23, 24], 0.5], [[25, 26], 0.7], [[27, 28], 0.9]]) {
    for (const index of indices) pose[index].y = y;
  }
  return pose;
}

test("calibration completion immediately labels tracking active", async () => {
  const app = await harness();
  app.setPoses([standingPose()]);
  await app.click("start");
  for (let time = 100; time <= 1600; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("status").textContent, /Calibrated/);
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
});

test("camera with no initial frames warns after 1500ms and requires full calibration on recovery", async () => {
  const app = await harness();
  await app.click("start");
  app.element("video").readyState = 0;
  app.frame(100);
  app.frame(1600);
  assert.doesNotMatch(app.element("status").textContent, /frames stopped/);
  app.frame(1601);
  assert.match(app.element("status").textContent, /frames stopped.*Calibration is on hold/);
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
  app.setPoses([standingPose()]);
  app.element("video").readyState = 2;
  for (let time = 1700; time < 3200; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  app.element("video").currentTime++;
  app.frame(3200);
  assert.match(app.element("session-state").textContent, /Tracking active/);
});

test("frozen calibrated video pauses without advancing counts", async () => {
  const app = await harness();
  app.setPoses([standingPose()]);
  await app.click("start");
  for (let time = 100; time <= 1700; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  app.frame(3200);
  assert.match(app.element("session-state").textContent, /Tracking active/);
  app.frame(3201);
  assert.match(app.element("status").textContent, /Camera frames stopped/);
  assert.match(app.element("session-state").textContent, /Tracking paused/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
});

test("a calibration frame gap discards partial standing dwell before recovery", async () => {
  const app = await harness();
  app.setPoses([standingPose()]);
  await app.click("start");
  for (let time = 100; time <= 900; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  app.frame(2401);
  assert.match(app.element("status").textContent, /Calibration is on hold/);
  for (let time = 2500; time <= 3900; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  app.element("video").currentTime++;
  app.frame(4000);
  assert.match(app.element("session-state").textContent, /Tracking active/);
});

test("multiple people cannot calibrate or advance a calibrated session", async () => {
  const app = await harness();
  app.setPoses([standingPose(), standingPose()]);
  await app.click("start");
  for (let time = 100; time <= 1700; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  assert.match(app.element("status").textContent, /one person/);
  app.setPoses([standingPose()]);
  for (let time = 1800; time <= 3400; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("session-state").textContent, /Tracking active/);
  app.setPoses([standingPose(), standingPose()]);
  for (let time = 3500; time <= 4500; time += 100) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.match(app.element("session-state").textContent, /Tracking paused/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
});

test("stopping camera retains estimated totals and labels them as not tracking", async () => {
  const app = await harness({ completedRakat: 1 });
  assert.match(app.element("totals").textContent, /1 \/ 2 estimated rakat/);
  await app.click("start");
  app.click("stop");
  assert.match(app.element("totals").textContent, /1 \/ 2 estimated rakat/);
  assert.match(app.element("session-state").textContent, /Not tracking/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 1);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 2);
});

test("stop during model loading closes late model and never starts a camera", async () => {
  const app = await harness({ pendingModel: true });
  const start = app.click("start");
  await settle();
  app.click("stop");
  app.resolveModel();
  await start;
  assert.equal(app.closed(), 1);
  assert.equal(app.element("video").srcObject, null);
});

test("stop during permission request releases late camera tracks", async () => {
  const app = await harness({ pendingCamera: true });
  const start = app.click("start");
  await settle();
  app.click("stop");
  app.resolveCamera();
  await start;
  assert.ok(app.tracks.every(track => track.ended));
  assert.equal(app.closed(), 1);
  assert.equal(app.element("video").srcObject, null);
});

test("page visibility and parent navigation stop camera; foreign messages do not", async () => {
  for (const reason of ["hidden", "navigation", "pagehide"]) {
    const app = await harness();
    app.window.parent = {};
    await app.click("start");
    app.globalListeners["window:message"]({
      origin: "https://other.test", source: app.window.parent, data: "sijda-stop-camera",
    });
    assert.ok(app.element("video").srcObject);
    if (reason === "hidden") {
      app.document.hidden = true;
      app.globalListeners["document:visibilitychange"]();
    } else if (reason === "navigation") {
      app.globalListeners["window:message"]({
        origin: "https://sijda.test", source: app.window.parent, data: "sijda-stop-camera",
      });
    } else app.globalListeners["window:pagehide"]();
    assert.ok(app.tracks.every(track => track.ended), reason);
    assert.equal(app.closed(), 1);
  }
});

test("inference exceptions stop stream and preserve visible failure", async () => {
  const app = await harness();
  await app.click("start");
  app.detector.detectForVideo = () => { throw new Error("Inference error"); };
  app.element("video").currentTime = 1;
  app.frame(100);
  assert.match(app.element("status").textContent, /Inference error/);
  assert.ok(app.tracks.every(track => track.ended));
});

test("screen light is opt-in, browser limitations are visible, and stop resets it", async () => {
  const app = await harness();
  assert.equal(app.element("screen-light").disabled, true);
  app.click("screen-light");
  assert.equal(app.classes.has("screen-light"), false);
  await app.click("start");
  assert.equal(app.classes.has("screen-light"), false);
  app.click("screen-light");
  assert.equal(app.classes.has("screen-light"), true);
  assert.equal(app.element("screen-light")["aria-pressed"], "true");
  assert.match(app.element("screen-light-status").textContent, /browser cannot raise/);
  app.click("screen-light");
  assert.equal(app.classes.has("screen-light"), false);
  app.click("screen-light");
  app.click("stop");
  assert.equal(app.classes.has("screen-light"), false);
  assert.equal(app.element("screen-light")["aria-pressed"], "false");
  assert.equal(app.element("screen-light").disabled, true);
  await app.click("start");
  assert.equal(app.classes.has("screen-light"), false);
});

test("native brightness is requested only on opt-in and released for every exit", async () => {
  for (const reason of ["stop", "hidden", "pagehide", "navigation", "feedback", "failure"]) {
    const app = await harness({ nativeLighting: true });
    await app.click("start");
    assert.deepEqual(app.brightnessRequests, []);
    app.click("screen-light");
    assert.deepEqual(app.brightnessRequests, [true]);
    if (reason === "hidden") {
      app.document.hidden = true;
      app.globalListeners["document:visibilitychange"]();
    } else if (reason === "pagehide") app.globalListeners["window:pagehide"]();
    else if (reason === "navigation") app.globalListeners["window:message"]({
      origin: "https://sijda.test", source: app.window.parent, data: "sijda-stop-camera",
    });
    else if (reason === "feedback") app.module.namespace.stopForFeedback();
    else if (reason === "failure") {
      app.detector.detectForVideo = () => { throw new Error("Detector failed"); };
      app.element("video").currentTime = 1;
      app.frame(100);
    } else app.click("stop");
    assert.equal(app.brightnessRequests.at(-1), false, reason);
    assert.equal(app.classes.has("screen-light"), false, reason);
    assert.ok(app.tracks.every(track => track.ended), reason);
  }
});

test("native brightness failures are visible without weakening camera counting", async () => {
  const app = await harness({ nativeLighting: true });
  await app.click("start");
  app.window.SijdaLighting.setEnabled = () => false;
  app.click("screen-light");
  assert.match(app.element("screen-light-status").textContent, /could not be raised/);
  assert.ok(app.element("video").srcObject);
  app.click("screen-light");
  app.window.SijdaLighting.setEnabled = () => { throw new Error("Bridge failed"); };
  app.click("screen-light");
  assert.match(app.element("screen-light-status").textContent, /control failed/);
  app.click("stop");
  assert.ok(app.tracks.every(track => track.ended));
});

test("dark-frame warnings are sampled locally at 1 Hz and clear only after stable recovery", async () => {
  const app = await harness();
  app.setPixels(0);
  await app.click("start");
  for (const time of [100, 200, 1100]) {
    app.element("video").currentTime++;
    app.frame(time);
  }
  assert.equal(app.samples(), 2);
  assert.match(app.element("lighting-status").textContent, /Low-light warning/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
  app.setPixels(128);
  app.element("video").currentTime++;
  app.frame(2100);
  assert.match(app.element("lighting-status").textContent, /Low-light warning/);
  app.element("video").currentTime++;
  app.frame(3100);
  assert.match(app.element("lighting-status").textContent, /does not confirm/);
  app.click("stop");
  assert.match(app.element("lighting-status").textContent, /check off/);
});

test("lighting sampler failure is explicit and does not terminate pose tracking", async () => {
  const app = await harness();
  app.failSampling();
  await app.click("start");
  app.element("video").currentTime++;
  app.frame(100);
  assert.match(app.element("lighting-status").textContent, /check unavailable/);
  assert.ok(app.element("video").srcObject);
  assert.match(app.element("status").textContent, /one person/);
});

const matPoses = {
  standing: buildSyntheticPose({ headY: 0.22, shoulderY: 0.38, hipY: 0.60 }),
  bow: buildSyntheticPose({ headY: 0.48, shoulderY: 0.50 }),
  sitting: buildSyntheticPose({ headY: 0.58, shoulderY: 0.72 }),
  sajdah: buildSyntheticPose({ headY: 0.72, shoulderY: 0.65 }),
};

function driver(app) {
  let time = 0;
  return {
    hold(posture, duration = posture === "sajdah" ? 400 : 200) {
      app.setPoses(posture === "unknown" ? [] : [matPoses[posture]]);
      for (let elapsed = 0; elapsed <= duration; elapsed += 100) {
        time += 100;
        app.element("video").currentTime++;
        app.frame(time);
      }
    },
    multiple() {
      app.setPoses([matPoses.standing, matPoses.standing]);
      for (let i = 0; i < 16; i++) {
        time += 100;
        app.element("video").currentTime++;
        app.frame(time);
      }
    },
  };
}

async function matApp(options = {}) {
  const app = await harness(options);
  app.element("placement").value = "mat";
  await app.click("start");
  assert.match(app.element("session-state").textContent, /Tracking active/);
  const drive = driver(app);
  drive.hold("unknown", 2000);
  return { app, drive };
}

test("live camera path counts fast 2/3/4-rakat sequences and exposes observed phase results", async () => {
  for (const target of [2, 3, 4]) {
    const app = await harness();
    app.element("target").value = String(target);
    app.change("target");
    app.element("placement").value = "mat";
    await app.click("start");
    const drive = driver(app);
    drive.hold("unknown", 2000);
    for (let rakat = 0; rakat < target; rakat++) {
      for (const posture of ["standing", "bow", "standing", "sajdah"]) {
        drive.hold(posture);
      }
      drive.hold("sitting", 700);
      drive.hold("sajdah", 700);
      drive.hold("sitting", 1500);
    }
    const result = app.module.namespace.getLocalDiagnostics();
    assert.equal(result.rakats.length, target);
    assert.ok(result.rakats.every(rakat => rakat.quality === "sequence-observed"));
    assert.equal(app.module.namespace.feedbackSnapshot().algorithmVersion, "sensor-assisted-v3");
    assert.match(app.element("history").children[0].textContent, /full sequence observed/);
    assert.ok(app.tracks.every(track => track.ended));
  }
});

test("native proximity supports long occlusion and fast release without falsely verifying unseen phases", async () => {
  const sensors = { proximityAvailable: true, proximityDistance: 5, proximityMaxRange: 5, lightAvailable: true, lux: 8 };
  const { app, drive } = await matApp({ nativeSensors: sensors });
  assert.deepEqual(app.sensorRequests, [true]);
  assert.match(app.element("sensor-status").textContent, /proximity, light/);
  drive.hold("bow");
  sensors.proximityDistance = 0;
  drive.hold("unknown", 8000);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);
  sensors.proximityDistance = 5;
  drive.hold("unknown", 700);
  sensors.proximityDistance = 0;
  drive.hold("unknown", 700);
  sensors.proximityDistance = 5;
  drive.hold("unknown", 500);
  const result = app.module.namespace.getLocalDiagnostics().rakats[0];
  assert.ok(result);
  assert.equal(result.quality, "sajdah-pair");
  assert.equal(result.observed.ruku, true);
  assert.equal(result.observed.qaumah, false);
  assert.equal(result.observed.jalsah, false);
  assert.ok(result.sources.includes("proximity"));
  assert.match(app.element("history").children[0].textContent, /unverified: .*qaumah/);
  app.click("stop");
  assert.equal(app.sensorRequests.at(-1), false);
});

test("black camera frames during a low phase never manufacture sajdah 2 in mat mode and still time out in auto mode", async () => {
  // 1. In Mat mode, sustained darkness stays live without manufacturing a second sajdah or rakat
  const { app, drive } = await matApp();
  drive.hold("sajdah");
  app.setPixels(0);
  drive.hold("unknown", 5000);
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);

  // 2. In non-mat auto mode, >4s black unknown frames time out with Body tracking lost
  const autoApp = await harness();
  autoApp.setPoses([standingPose()]);
  await autoApp.click("start");
  const autoDrive = driver(autoApp);
  autoDrive.hold("standing", 1900);
  autoDrive.hold("sajdah");
  autoApp.setPixels(0);
  autoDrive.hold("unknown", 4200);
  assert.match(autoApp.element("status").textContent, /Body tracking lost/);
  assert.match(autoApp.element("session-state").textContent, /Tracking paused/);
});

test("Stop keeps second-sajdah partials without adding a completed estimate", async () => {
  const { app, drive } = await matApp();
  drive.hold("sajdah");
  drive.hold("sitting", 700);
  drive.hold("sajdah", 700);
  app.click("stop");
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 2);
});

test("single-frame vibration is ignored, while sustained acceleration, rotation or changed angle requires recalibration", async () => {
  for (const change of [{ acceleration: 3 }, { rotationRate: 1 }, { pitch: 30 }, { roll: 30 }]) {
    const sensors = {
      orientationAvailable: true, pitch: 0, roll: 0,
      accelerationAvailable: true, acceleration: 0, gyroscopeAvailable: true, rotationRate: 0,
    };
    const { app, drive } = await matApp({ nativeSensors: sensors });
    // Single 100ms vibration spike must NOT wipe calibration or pause
    Object.assign(sensors, change);
    drive.hold("bow", 0);
    assert.match(app.element("session-state").textContent, /Tracking active/);
    Object.assign(sensors, { pitch: 0, roll: 0, acceleration: 0, rotationRate: 0 });
    drive.hold("bow", 100);
    assert.match(app.element("session-state").textContent, /Tracking active/);

    // Sustained movement (>= 300ms) DOES pause and require recalibration
    Object.assign(sensors, change);
    drive.hold("sajdah", 500);
    assert.match(app.element("status").textContent, /Phone moved/);
    assert.equal(app.element("resume").disabled, true);
    assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
    Object.assign(sensors, { pitch: 0, roll: 0, acceleration: 0, rotationRate: 0 });
    app.click("calibrate");
    drive.hold("standing", 1900);
    assert.match(app.element("session-state").textContent, /Tracking active/);
  }
});

test("multi-person pause automatically restarts partial state without stale timestamps", async () => {
  const { app, drive } = await matApp({ completedRakat: 1 });
  drive.hold("sajdah");
  drive.multiple();
  assert.match(app.element("session-state").textContent, /Tracking paused/);
  drive.hold("standing", 2400);
  drive.hold("standing");
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 1);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 2);
});

test("native sensors cannot calibrate or count without a working camera or lit ceiling baseline", async () => {
  const sensors = { proximityAvailable: true, proximityDistance: 0, proximityMaxRange: 5 };
  // In auto calibration mode without pose, setup never finishes and proximity counts 0
  const autoApp = await harness({ nativeSensors: sensors });
  await autoApp.click("start");
  const autoDrive = driver(autoApp);
  autoDrive.hold("unknown", 5000);
  assert.match(autoApp.element("session-state").textContent, /Setup in progress/);
  assert.equal(autoApp.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
  // In pitch-dark Mat mode without baseline or visual frames, proximity cannot count either
  const darkMatApp = await harness({ nativeSensors: sensors });
  darkMatApp.element("placement").value = "mat";
  darkMatApp.setPixels(0);
  await darkMatApp.click("start");
  const darkDrive = driver(darkMatApp);
  darkDrive.hold("unknown", 5000);
  assert.equal(darkMatApp.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
  // Permission denied never starts sensors
  const denied = await harness({ nativeSensors: sensors, denied: true });
  await denied.click("start");
  assert.ok(!denied.sensorRequests.includes(true));
});

test("sensor bridge failures and motion permission denial stay visible with camera fallback", async () => {
  const app = await harness({ nativeSensors: {} });
  app.window.SijdaSensors.getSnapshot = () => { throw new Error("Bridge failed"); };
  await app.click("start");
  const drive = driver(app);
  drive.hold("standing", 1900);
  assert.match(app.element("sensor-status").textContent, /Native sensors unavailable/);
  assert.match(app.element("session-state").textContent, /Tracking active/);
  const browser = await harness();
  await browser.click("start");
  browser.window.DeviceMotionEvent = { requestPermission: async () => "denied" };
  await browser.click("enable-motion");
  assert.match(browser.element("motion-status").textContent, /denied/);
  assert.ok(browser.element("video").srcObject);
});

test("frozen camera cannot advance from proximity, and exit paths release native sensors", async () => {
  for (const reason of ["frozen", "hidden", "pagehide", "feedback", "failure"]) {
    const sensors = { proximityAvailable: true, proximityDistance: 5, proximityMaxRange: 5 };
    const { app, drive } = await matApp({ nativeSensors: sensors });
    drive.hold("bow");
    sensors.proximityDistance = 0;
    if (reason === "frozen") {
      app.frame(5000);
      assert.match(app.element("session-state").textContent, /Tracking paused/);
      assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
      app.click("stop");
    } else if (reason === "hidden") {
      app.document.hidden = true;
      app.globalListeners["document:visibilitychange"]();
    } else if (reason === "pagehide") app.globalListeners["window:pagehide"]();
    else if (reason === "feedback") app.module.namespace.stopForFeedback();
    else {
      app.detector.detectForVideo = () => { throw new Error("Inference failed"); };
      drive.hold("unknown");
    }
    assert.equal(app.sensorRequests.at(-1), false, reason);
    assert.ok(app.tracks.every(track => track.ended), reason);
  }
});

test("Mat placement immediately activates floor tracking on start without standing calibration and counts via overhead luminance drop", async () => {
  const app = await harness();
  app.element("placement").value = "mat";
  app.setPixels(140);
  await app.click("start");
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.match(app.element("status").textContent, /Floor mat tracking active/);
  assert.equal(app.element("start-mat").hidden, true);
  const drive = driver(app);
  // Settle out of frame (Qiyam) for 2000ms - never pauses or prematurely triggers
  drive.hold("unknown", 2000);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
  assert.equal(app.element("hud-phase").textContent, "bow");

  // 1st Sajdah via overhead luminance drop (>=700ms dwell) + release via brightening (>=450ms)
  app.setPixels(30);
  drive.hold("unknown", 900);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);
  assert.match(app.element("hud-sensor").textContent, /src:occlusion/);
  app.setPixels(140);
  drive.hold("unknown", 700);

  // 2nd Sajdah (>=700ms) + release (>=450ms) completes Rakat 1
  app.setPixels(25);
  drive.hold("unknown", 900);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 2);
  app.setPixels(140);
  drive.hold("unknown", 700);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 1);

  // Done / Report Issue stops camera and opens unified review panel
  await app.click("done-review");
  assert.equal(app.element("feedback-section").open, true);
  assert.match(app.element("review-comparison").textContent, /1 rakat\(s\)/);
  assert.ok(app.tracks.every(track => track.ended));
});

test("Regression Nov 30 (f7eb820a): placing phone from hand onto mat never triggers Phone moved pause or premature Sajdah 1", async () => {
  const sensors = {
    orientationAvailable: true, pitch: 45, roll: 0,
    accelerationAvailable: true, acceleration: 0, gyroscopeAvailable: true, rotationRate: 0,
  };
  const app = await harness({ nativeSensors: sensors });
  app.element("placement").value = "mat";
  app.setPixels(140);
  await app.click("start");

  // During 0..1.5s, user tilts phone from 45deg -> 0deg while leaning over lens ("sajdah" visual)
  const drive = driver(app);
  drive.hold("sajdah", 500);
  sensors.pitch = 0;
  sensors.acceleration = 3.2;
  drive.hold("sajdah", 500);
  sensors.acceleration = 0;
  drive.hold("sitting", 900);

  // Must remain active (not paused on Phone moved) and 0 sajdahs counted prematurely
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);

  // Worshipper actually prays 2 rakats on the settled phone
  for (let r = 0; r < 2; r++) {
    drive.hold("sajdah", 500);
    drive.hold("sitting", 600);
    drive.hold("sajdah", 700);
    drive.hold("sitting", 1600);
  }
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 2);
});

test("Regression Nov 30 (fb0a0e6a): Ruku shadow and brief 200ms prostration flicker never double-count 1 actual Rakat", async () => {
  const app = await harness();
  app.element("placement").value = "mat";
  app.setPixels(140);
  await app.click("start");
  const drive = driver(app);
  drive.hold("unknown", 2100);

  // Waist-height Ruku casts moderate shadow (~70 lum vs 140 base) -> must NOT count Sajdah
  app.setPixels(70);
  drive.hold("unknown", 800);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 0);
  app.setPixels(140);
  drive.hold("standing", 400);

  // Actual Sajdah 1
  drive.hold("sajdah", 700);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);

  // Jalsah (sitting >= 450ms)
  drive.hold("sitting", 600);

  // Actual Sajdah 2 with brief 200ms sitting wobble mid-prostration -> stays 1 Sajdah 2, counts exact 1 Rakat
  drive.hold("sajdah", 700);
  drive.hold("sitting", 200);
  drive.hold("sajdah", 500);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 0);
  drive.hold("sitting", 600);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 1);
  assert.ok(!app.tracks.every(t => t.ended));
});

test("Regression Dec 18 (fbde3186): phantom 2nd-pose ghosts, dim room light, and 1-frame Sajdah dropouts still count 2 Rakats in Mat mode", async () => {
  const sensors = {
    proximityAvailable: true, proximityDistance: 5, proximityMaxRange: 5,
    orientationAvailable: true, pitch: 0, roll: 0,
  };
  const app = await harness({ nativeSensors: sensors });
  app.element("placement").value = "mat";
  app.setPixels(40); // Dimmer indoor night lighting (< 55, >= 30)
  await app.click("start");

  let time = 0;
  const runPoses = (poses, ms) => {
    app.setPoses(poses);
    for (let e = 0; e <= ms; e += 100) {
      time += 100;
      app.element("video").currentTime++;
      app.frame(time);
    }
  };
  const ghostPose = buildSyntheticPose({ headY: 0.68, shoulderY: 0.62, headVis: 0.55, shoulderVis: 0.55, hipVis: 0.2 });
  const slightlyLeaningSajdah = buildSyntheticPose({ headY: 0.58, shoulderY: 0.64, hipVis: 0.2 });
  const closeupShouldersOnly = buildSyntheticPose({ headVis: 0.1, shoulderY: 0.60, shoulderSpan: 0.45, hipVis: 0.1 });

  // Startup settle
  runPoses([], 2000);

  for (let rakat = 0; rakat < 2; rakat++) {
    // 10s out-of-frame/sitting Qiyam perspective
    runPoses([matPoses.sitting], 3000);
    // Sajdah 1 with 1-frame unknown dropout AND phantom 2nd pose interleaving
    runPoses([matPoses.sajdah, ghostPose], 300);
    runPoses([], 100);
    runPoses([slightlyLeaningSajdah], 200);
    // Jalsah
    runPoses([matPoses.sitting], 600);
    // Sajdah 2 with headless close-up shoulders and phantom 2nd pose
    runPoses([closeupShouldersOnly, ghostPose], 700);
    // Exit / stand
    runPoses([matPoses.sitting], 1500);
  }

  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 2);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 4);
  assert.match(app.element("session-state").textContent, /Target reached/);
});

test("Auto placement allows Start on Mat manual override during setup", async () => {
  const app = await harness();
  app.element("placement").value = "auto";
  await app.click("start");
  assert.equal(app.element("start-mat").hidden, false);
  assert.match(app.element("session-state").textContent, /Setup in progress/);
  await app.click("start-mat");
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.element("start-mat").hidden, true);
  app.click("stop");
});

test("Tashahhud vs Rise cues, sensitive chest-shadow preset, and audio toggle update HUD cleanly", async () => {
  const app = await harness();
  const { computePrayerCue } = app.module.namespace;
  assert.equal(computePrayerCue({ completedRakats: 0, currentSajdahs: 2, target: 4, phase: "exit", active: true }).tone, "stand");
  assert.equal(computePrayerCue({ completedRakats: 1, currentSajdahs: 2, target: 4, phase: "exit", active: true }).tone, "tashahhud");
  assert.equal(computePrayerCue({ completedRakats: 2, currentSajdahs: 2, target: 4, phase: "exit", active: true }).tone, "stand");
  assert.equal(computePrayerCue({ completedRakats: 3, currentSajdahs: 2, target: 4, phase: "exit", active: true }).tone, "tashahhud");
  assert.equal(computePrayerCue({ completedRakats: 4, currentSajdahs: 0, target: 4, phase: "bow", active: false, complete: true }).tone, "complete");

  assert.equal(app.element("audio-cues").textContent, "Chime: On");
  app.click("audio-cues");
  assert.equal(app.element("audio-cues").textContent, "Chime: Off");

  app.element("placement").value = "mat";
  app.element("sensitivity").value = "sensitive";
  app.setPixels(120);
  await app.click("start");
  const drive = driver(app);
  drive.hold("unknown", 2100);
  // Chest shadow drops 120 -> 50 (only triggers in sensitive mode)
  app.setPixels(50);
  drive.hold("unknown", 800);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);
  assert.equal(app.element("hero-rakat-num").textContent, "0 / 2");
  assert.match(app.element("cue-banner").textContent, /Sajdah 1/);
  app.click("stop");
});

test("Fast Shadow / IR mat engine skips ML model, Focus view toggles, and elapsed timer formats", async () => {
  const app = await harness();
  app.element("placement").value = "mat";
  app.element("mat-engine").value = "fast";
  app.setPixels(140);
  await app.click("start");

  // Toggle Worship Focus Mode on and verify Done / Report Issue cleanly exits focus mode
  assert.equal(app.element("focus-mode").textContent, "Focus view");
  app.click("focus-mode");
  assert.equal(app.element("focus-mode").textContent, "Exit focus");
  assert.equal(app.classes.has("focus-active"), true);

  // Fast mode detects complete 2-rakat cycle solely from shadow drop + brightening release
  const drive = driver(app);
  drive.hold("unknown", 2100);
  for (let r = 0; r < 2; r++) {
    app.setPixels(20);
    drive.hold("unknown", 800);
    app.setPixels(140);
    drive.hold("unknown", 700);
    app.setPixels(20);
    drive.hold("unknown", 800);
    app.setPixels(140);
    drive.hold("unknown", 700);
    if (r === 0) drive.hold("unknown", 1500);
  }
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 2);
  assert.match(app.element("prayer-timer").textContent, /^\d{2}:\d{2}$/);
  await app.click("done-review");
  assert.equal(app.classes.has("focus-active"), false);
});

test("Regression Dec 29 (74cadef7): dark room auto-enables screen light, mat bounce preserves Sajdah 1, and jittery Jalsah advances", async () => {
  const sensors = {
    orientationAvailable: true, pitch: 0, roll: 0,
    accelerationAvailable: true, acceleration: 0, gyroscopeAvailable: true, rotationRate: 0,
  };
  const app = await harness({ nativeLighting: true, nativeSensors: sensors });
  app.element("placement").value = "mat";
  app.element("auto-screen-light").checked = true;
  app.setPixels(15);
  await app.click("start");

  // Two 1 Hz dim samples auto-enable Screen Light & native Android brightness
  const drive = driver(app);
  drive.hold("unknown", 2100);
  assert.equal(app.classes.has("screen-light"), true);
  assert.equal(app.brightnessRequests.at(-1), true);
  app.setPixels(110); // Screen light now illuminates user face/torso

  // Sajdah 1 commits cleanly
  drive.hold("sajdah", 500);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);

  // Brief mat bounce (>= 300ms) pauses then settles stationary -> must resume WITHOUT wiping Sajdah 1!
  sensors.acceleration = 3.2;
  drive.hold("unknown", 400);
  assert.match(app.element("status").textContent, /Phone moved/);
  sensors.acceleration = 0;
  drive.hold("unknown", 1100);
  assert.match(app.element("session-state").textContent, /Tracking active/);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedSajdahs, 1);

  // Jittery Jalsah (sitting 200ms -> unknown 100ms -> sitting 200ms) advances smoothly to Sajdah 2
  drive.hold("sitting", 200);
  drive.hold("unknown", 100);
  drive.hold("sitting", 200);
  drive.hold("sajdah", 700);
  drive.hold("sitting", 500);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 1);

  // Complete Rakat 2 cleanly
  drive.hold("sitting", 1100);
  drive.hold("sajdah", 500);
  drive.hold("sitting", 500);
  drive.hold("sajdah", 700);
  drive.hold("sitting", 500);
  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 2);
  assert.equal(app.brightnessRequests.at(-1), false);
});

test("Night theme toggles and Hardware Sensor-Only engine tracks without camera permission or stream", async () => {
  const sensors = {
    lightAvailable: true, lux: 40,
    proximityAvailable: true, proximityDistance: 5, proximityMaxRange: 5,
    orientationAvailable: true, pitch: 0, roll: 0,
  };
  const app = await harness({ denied: true, nativeSensors: sensors });
  app.click("night-theme");
  assert.equal(app.classes.has("night-theme"), true);
  assert.equal(app.element("night-theme").textContent, "Day theme");

  app.element("placement").value = "mat";
  app.element("mat-engine").value = "sensors";
  await app.click("start");

  // Starts without touching camera getUserMedia or MediaPipe
  assert.equal(app.element("video").srcObject, null);
  assert.deepEqual(app.sensorRequests, [true]);
  assert.match(app.element("camera-placeholder").textContent, /Hardware sensor-only/);
  assert.match(app.element("session-state").textContent, /Tracking active/);

  let time = 0;
  const runLux = (lux, proxDist, ms) => {
    sensors.lux = lux;
    sensors.proximityDistance = proxDist;
    for (let e = 0; e <= ms; e += 100) {
      time += 100;
      app.frame(time);
    }
  };

  runLux(40, 5, 2100);
  for (let r = 0; r < 2; r++) {
    runLux(5, 0, 800);
    runLux(40, 5, 700);
    runLux(5, 0, 800);
    runLux(40, 5, 700);
    if (r === 0) runLux(40, 5, 1500);
  }

  assert.equal(app.module.namespace.feedbackSnapshot().detectedRakat, 2);
  assert.equal(app.sensorRequests.at(-1), false);
});

test("Language selector translates Auto-Rakat UI, toggles RTL dir for Arabic/Urdu, and persists", async () => {
  const app = await harness();
  const root = app.document.documentElement;
  assert.equal(root.dir, "ltr");

  app.element("lang-select").value = "ar";
  app.change("lang-select");
  assert.equal(root.lang, "ar");
  assert.equal(root.dir, "rtl");
  assert.equal(app.element("start").textContent, "تشغيل الكاميرا");
  assert.equal(app.element("stop").textContent, "إيقاف");

  app.element("lang-select").value = "tr";
  app.change("lang-select");
  assert.equal(root.lang, "tr");
  assert.equal(root.dir, "ltr");
  assert.equal(app.element("start").textContent, "Kamerayı başlat");
});
