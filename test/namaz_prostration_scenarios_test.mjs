import test from "node:test";
import assert from "node:assert/strict";
import {
  RakatCounter,
  classifyPose,
  standingCalibration,
  adaptiveCalibration,
  detectOrientation,
  diagnosePlacement,
  upperFeatures,
  filterValidPoses,
  selectPrimaryPose,
  DEFAULT_MAT_CALIBRATION,
} from "../web/rakat/counter.mjs";

function namazSession(target = 2) {
  const counter = new RakatCounter(target, { adaptive: true });
  let time = 1000;
  return {
    counter,
    time: () => time,
    hold(posture, duration = 800) {
      for (let elapsed = 0; elapsed <= duration; elapsed += 100) {
        counter.observe(posture, time);
        time += 100;
      }
    },
    tick(ms = 100) {
      time += ms;
    },
  };
}

function upperBodyLandmarks({ headY = 0.2, shoulderY = 0.38, hipY = 0.65 } = {}) {
  const points = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
  // Nose
  points[0] = { x: 0.5, y: headY, z: 0, visibility: 0.9 };
  // Left shoulder, Right shoulder
  points[11] = { x: 0.4, y: shoulderY, z: 0, visibility: 0.9 };
  points[12] = { x: 0.6, y: shoulderY, z: 0, visibility: 0.9 };
  // Hips
  points[23] = { x: 0.45, y: hipY, z: 0, visibility: 0.8 };
  points[24] = { x: 0.55, y: hipY, z: 0, visibility: 0.8 };
  return points;
}

test("Scenario 1: Complete 2-Rakat Fajr prayer from under-prostration placement", () => {
  const s = namazSession(2);

  // --- Rakat 1 ---
  s.hold("standing", 1200);   // Qiyam
  assert.equal(s.counter.phase, "bow");

  s.hold("bow", 1000);        // Ruku
  assert.equal(s.counter.phase, "upright");

  s.hold("standing", 600);    // Qaumah (rising from ruku)
  assert.equal(s.counter.phase, "firstSajdah");

  s.hold("sajdah", 1500);     // Sajdah 1 (forehead on prostration place over phone)
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");

  s.hold("sitting", 1000);    // Jalsa (sitting between sajdahs, head pulled back)
  assert.equal(s.counter.phase, "secondSajdah");

  s.hold("sajdah", 1500);     // Sajdah 2 (second prostration)
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  s.hold("standing", 1000);   // Rising to stand for Rakat 2
  assert.equal(s.counter.rakats.length, 1);
  assert.equal(s.counter.sajdahs, 0);
  assert.equal(s.counter.complete, false);

  // --- Rakat 2 ---
  s.hold("bow", 1000);        // Ruku
  s.hold("standing", 600);    // Standing
  s.hold("sajdah", 1500);     // Sajdah 1
  assert.equal(s.counter.sajdahs, 1);

  s.hold("sitting", 1000);    // Jalsa
  s.hold("sajdah", 1500);     // Sajdah 2
  assert.equal(s.counter.sajdahs, 2);

  s.hold("sitting", 1500);    // Final Tashahhud (sitting at end of 2nd rakat)
  assert.equal(s.counter.rakats.length, 2);
  assert.equal(s.counter.complete, true);
  assert.equal(s.counter.paused, false);
});

test("Scenario 2: Complete 3-Rakat Maghrib prayer with middle and final Tashahhud", () => {
  const s = namazSession(3);

  // Rakat 1
  s.hold("standing", 1000);
  s.hold("bow", 800);
  s.hold("standing", 600);
  s.hold("sajdah", 1200);
  s.hold("sitting", 800);
  s.hold("sajdah", 1200);
  s.hold("standing", 800); // Rise for Rakat 2
  assert.equal(s.counter.rakats.length, 1);

  // Rakat 2
  s.hold("bow", 800);
  s.hold("standing", 600);
  s.hold("sajdah", 1200);
  s.hold("sitting", 800);
  s.hold("sajdah", 1200);
  s.hold("sitting", 1500); // Middle Tashahhud (sitting at end of Rakat 2)
  assert.equal(s.counter.rakats.length, 2);

  // Rakat 3
  s.hold("standing", 1000); // Rise for Rakat 3
  s.hold("bow", 800);
  s.hold("standing", 600);
  s.hold("sajdah", 1200);
  s.hold("sitting", 800);
  s.hold("sajdah", 1200);
  s.hold("sitting", 1500); // Final Tashahhud
  assert.equal(s.counter.rakats.length, 3);
  assert.equal(s.counter.complete, true);
});

test("Scenario 3: Complete 4-Rakat Dhuhr/Asr/Isha prayer progression", () => {
  const s = namazSession(4);

  for (let r = 1; r <= 4; r++) {
    s.hold("standing", 800);
    s.hold("bow", 700);
    s.hold("standing", 600);
    s.hold("sajdah", 1000);
    assert.equal(s.counter.sajdahs, 1);
    s.hold("sitting", 700);
    s.hold("sajdah", 1000);
    assert.equal(s.counter.sajdahs, 2);

    // After rakat 4, sit for final tashahhud; otherwise rise or sit for 1st tashahhud
    const nextExit = (r === 2 || r === 4) ? "sitting" : "standing";
    s.hold(nextExit, 900);
    assert.equal(s.counter.rakats.length, r);
    assert.equal(s.counter.sajdahs, 0);
  }
  assert.equal(s.counter.complete, true);
});

test("Scenario 4: Prolonged prostration (Dua in Sujud) never double-counts or causes pause", () => {
  const s = namazSession(2);
  s.hold("standing");
  s.hold("bow");
  s.hold("standing");

  // Held in Sajdah for 8 seconds (8000ms) making sincere supplication
  s.hold("sajdah", 8000);
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.paused, false);

  s.hold("sitting");
  assert.equal(s.counter.phase, "secondSajdah");

  // Second sajdah held for 5 seconds
  s.hold("sajdah", 5000);
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.paused, false);

  s.hold("standing");
  assert.equal(s.counter.rakats.length, 1);
});

test("Scenario 5: Brief accidental hand-sweep or shadow (<400ms) does not advance sajdah count", () => {
  const s = namazSession(2);
  s.hold("standing");
  s.hold("bow");
  s.hold("standing");
  assert.equal(s.counter.phase, "firstSajdah");

  // Hand momentarily sweeps past camera for 300ms (pacing filter)
  s.hold("sajdah", 300);
  assert.equal(s.counter.sajdahs, 0); // Must not advance!
  assert.equal(s.counter.phase, "firstSajdah");

  // Genuine prostration held for full dwell (1000ms)
  s.hold("sajdah", 1000);
  assert.equal(s.counter.sajdahs, 1);
});

test("Scenario 6: Darkness alone cannot establish sajdah without camera evidence", () => {
  const matCal = { mode: "mat", orientation: "flat" };

  assert.equal(classifyPose(null, matCal, { proximity: true }), "unknown");

  // 2. Device WITHOUT proximity sensor: camera lens occluded/darkened by forehead
  assert.equal(classifyPose(null, matCal, { isCovered: true, proximity: false }), "unknown");
  assert.equal(classifyPose(null, matCal, { opticalProximity: true, proximity: false }), "unknown");

  // 3. User raises head back into sitting position: lens is uncovered, face at sitting scale
  const sitting = upperBodyLandmarks({ headY: 0.45, shoulderY: 0.65 });
  assert.equal(classifyPose(sitting, matCal, { isCovered: false, proximity: false, faceScale: 0.4 }), "sitting");

  // 4. User stands up: body is further away
  const standing = upperBodyLandmarks({ headY: 0.18, shoulderY: 0.35 });
  assert.equal(classifyPose(standing, matCal, { isCovered: false, proximity: false, faceScale: 0.1 }), "standing");
});

test("Scenario 7: Propped 25° floor angle classifies all Namaz postures with feet cropped", () => {
  const floorCal = {
    mode: "upper",
    headY: 0.20,
    shoulderY: 0.38,
    torsoSpan: 0.18,
  };
  const context = { allowPartial: true, pitch: 25, orientation: "inclined" };

  // Standing: head high, torso upright
  const standPts = upperBodyLandmarks({ headY: 0.20, shoulderY: 0.38, hipY: 0.65 });
  assert.equal(classifyPose(standPts, floorCal, context), "standing");

  // Bowing (Ruku): head and shoulders descend and level out
  const bowPts = upperBodyLandmarks({ headY: 0.45, shoulderY: 0.48, hipY: 0.60 });
  assert.equal(classifyPose(bowPts, floorCal, context), "bow");

  // Sitting (Jalsa): upright torso but lower than standing
  const sitPts = upperBodyLandmarks({ headY: 0.45, shoulderY: 0.66, hipY: 0.88 });
  assert.equal(classifyPose(sitPts, floorCal, context), "sitting");

  // Sajdah: head drops near bottom of frame or prostrates over phone
  const sajdahPts = upperBodyLandmarks({ headY: 0.82, shoulderY: 0.76, hipY: 0.70 });
  assert.equal(classifyPose(sajdahPts, floorCal, context), "sajdah");
});

test("Scenario 8: Adaptive calibration accepts floor prostration placement immediately", () => {
  const standUpper = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.40 });

  // Incline floor stand
  const cal1 = adaptiveCalibration(standUpper, { orientation: "inclined", pitch: 25 });
  assert.ok(cal1);
  assert.equal(cal1.mode, "upper");
  assert.equal(cal1.headY, 0.22);

  // Flat on prayer mat
  const cal2 = adaptiveCalibration(standUpper, { orientation: "flat", pitch: 0 });
  assert.ok(cal2);
  assert.equal(cal2.mode, "mat");
});

test("Scenario 9: Orientation detection accurately categorizes real-world phone placements", () => {
  assert.equal(detectOrientation(0, 0), "flat");         // Flat on prayer mat
  assert.equal(detectOrientation(15, 0), "flat");        // Slight cushion angle
  assert.equal(detectOrientation(35, 0), "inclined");    // Propped against book/wall
  assert.equal(detectOrientation(85, 0), "upright");     // Standing in phone dock
  assert.equal(detectOrientation(-30, 0), "downward");   // Tilted away
});

test("Scenario 10: Frame 0 proximity or leaning over phone does not prematurely count sajdah before standing", () => {
  const s = namazSession(2);
  // Phone placed on mat: proximity sensor or face very close as phone is being placed
  s.hold("sajdah", 1500);
  assert.equal(s.counter.sajdahs, 0, "Cannot count sajdah before user stands to begin prayer");
  assert.equal(s.counter.phase, "standing");

  // User stands upright for Qiyam
  s.hold("standing", 1000);
  assert.equal(s.counter.phase, "bow");
  assert.equal(s.counter.hasStood, true);

  // Now, prostration counts sajdah 1
  s.hold("sajdah", 1500);
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");
});

test("Scenario 11: Proximity flags cannot override a visible upright camera pose", () => {
  const cal = { mode: "mat" };
  const points = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.40 });

  // FAR value of 5.0 (Android Sensor.TYPE_PROXIMITY maximumRange)
  const farContext = {
    proximity: false,
    proximityDistance: 5.0,
    proximityMaxRange: 5.0,
  };
  const farPosture = classifyPose(points, cal, farContext);
  assert.notEqual(farPosture, "sajdah", "FAR proximity of 5.0cm must not trigger sajdah");
  assert.equal(farPosture, "standing");

  // NEAR value of 0.0 (object right over sensor)
  const nearContext = {
    proximity: true,
    proximityDistance: 0.0,
    proximityMaxRange: 5.0,
  };
  const nearPosture = classifyPose(points, cal, nearContext);
  assert.equal(nearPosture, "standing", "Visible upright posture must not be overridden by proximity");
});

test("Scenario 12: Carpet/floor reflection poses are filtered out and primary worshipper is tracked", () => {
  const mainPerson = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.40 });
  // Shadow or reflection on carpet/floor tile with low confidence / tiny span
  const reflectionPose = Array.from({ length: 33 }, () => ({ x: 0.8, y: 0.9, z: 0, visibility: 0.15 }));
  reflectionPose[0] = { x: 0.8, y: 0.9, z: 0, visibility: 0.2 };
  reflectionPose[11] = { x: 0.82, y: 0.92, z: 0, visibility: 0.1 };

  const valid = filterValidPoses([mainPerson, reflectionPose]);
  assert.equal(valid.length, 1, "Only the real worshipper passes landmark validation");

  const { pose, isMultiple } = selectPrimaryPose([mainPerson, reflectionPose]);
  assert.equal(isMultiple, false, "Must not trigger false multiple people detection for carpet reflection");
  assert.ok(pose, "Main worshipper pose must be tracked");
});

test("Scenario 13: Full 2-Rakat prayer when Jalsah appears as standing from under-prostration spot", () => {
  const s = namazSession(2);

  // Rakat 1
  s.hold("standing", 1200);   // Qiyam
  s.hold("sajdah", 1200);     // Sajdah 1
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");

  // Jalsa sitting viewed from ground prostration spot (head far up, looks upright/standing)
  s.hold("standing", 800);    // Jalsa separator
  assert.equal(s.counter.phase, "secondSajdah");

  s.hold("sajdah", 1200);     // Sajdah 2
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  // Rise to stand for Rakat 2
  s.hold("standing", 1000);
  assert.equal(s.counter.rakats.length, 1);
  assert.equal(s.counter.sajdahs, 0);

  // Rakat 2
  s.hold("sajdah", 1200);     // Sajdah 1
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");

  s.hold("standing", 800);    // Jalsa
  assert.equal(s.counter.phase, "secondSajdah");

  s.hold("sajdah", 1200);     // Sajdah 2
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  // Final Tashahhud (sitting)
  s.hold("sitting", 1000);
  assert.equal(s.counter.rakats.length, 2);
  assert.equal(s.counter.complete, true);
  assert.equal(s.counter.sajdahs, 0);
});

test("Scenario 14: Synthetic coarse-transition regression with a short, observed separator", () => {
  // Transition logs are not frame recordings; explicit separator holds are supplied here.
  const counter = new RakatCounter(2, { adaptive: true });

  // 1. Frame 0: user leaning over phone to tap start
  counter.observe("sajdah", 100);
  counter.observe("sajdah", 700);
  assert.equal(counter.sajdahs, 0, "Initial phone setup proximity must not count sajdah before standing");

  // 2. User stands upright in Qiyam
  counter.observe("standing", 1500);
  counter.observe("standing", 2200);
  assert.equal(counter.phase, "bow");
  assert.equal(counter.sajdahs, 0, "Standing in Qiyam recitation must not trigger sajdah");

  // 3. User bows and drops to first Sajdah
  counter.observe("standing", 2800);
  counter.observe("sajdah", 3500);
  counter.observe("sajdah", 4200);
  assert.equal(counter.sajdahs, 1, "First sajdah must be recorded");
  assert.equal(counter.phase, "between");

  // 4. User rises up to Jalsah (sitting between two sajdahs viewed from prostration spot)
  // Even if brief or fluctuating
  counter.observe("standing", 5000);
  counter.observe("standing", 5200);

  // 5. User prostrates for second Sajdah
  counter.observe("sajdah", 5800);
  counter.observe("sajdah", 6600);
  assert.equal(counter.sajdahs, 2, "Second sajdah MUST be recorded and not remain stuck at 1!");
  assert.equal(counter.phase, "exit");

  // 6. User rises from second sajdah to stand for Rakat 2
  counter.observe("standing", 7500);
  counter.observe("standing", 8200);
  assert.equal(counter.rakats.length, 1, "Rakat 1 must be completed!");
  assert.equal(counter.sajdahs, 0, "Sajdah counter must reset for next rakat");

  // 7. Rakat 2: user performs two sajdahs and finishes
  counter.observe("sajdah", 9000);
  counter.observe("sajdah", 9700);
  assert.equal(counter.sajdahs, 1);
  counter.observe("standing", 10400);
  counter.observe("standing", 10600);
  counter.observe("sajdah", 11100);
  counter.observe("sajdah", 11800);
  assert.equal(counter.sajdahs, 2);

  // Final Tashahhud
  counter.observe("sitting", 12500);
  counter.observe("sitting", 13200);
  assert.equal(counter.rakats.length, 2, "Both rakats completed successfully!");
  assert.equal(counter.complete, true);
});

test("Scenario 15: Replay Report 5 - floor reflection during bow does not trigger false multiple people or abort prayer", () => {
  // Worshipper in bow pose
  const bowPerson = upperBodyLandmarks({ headY: 0.48, shoulderY: 0.50 });
  for (let i = 0; i <= 24; i++) {
    if (bowPerson[i]) bowPerson[i].visibility = 0.9;
  }
  // Secondary ghost pose / reflection on polished tiles with lower confidence (~score 6.5)
  const floorReflection = Array.from({ length: 33 }, () => ({ x: 0.4, y: 0.8, z: 0, visibility: 0.28 }));
  floorReflection[0] = { x: 0.45, y: 0.82, z: 0, visibility: 0.45 };
  floorReflection[11] = { x: 0.42, y: 0.85, z: 0, visibility: 0.42 };
  floorReflection[12] = { x: 0.48, y: 0.85, z: 0, visibility: 0.40 };

  const { pose, isMultiple } = selectPrimaryPose([bowPerson, floorReflection]);
  assert.equal(isMultiple, false, "Must not flag multiple people on floor reflection");
  assert.ok(pose, "Must track worshipper in bow");

  const cal = { mode: "mat", orientation: "flat" };
  const posture = classifyPose(pose, cal, { mode: "mat", orientation: "flat" });
  assert.equal(posture, "bow", "Must classify as bow");
});

test("Scenario 16: Synthetic proximity-supported occlusion preserves a long sajdah without duplicates", () => {
  const matCal = { mode: "mat", orientation: "flat", headY: 0.25 };
  const screenLightContext = {
    mode: "mat",
    orientation: "flat",
    proximity: false,
    opticalProximity: false,
    isCovered: false, // screen light lit up scene, so condition is normal (not dark/dim)
  };

  // 1. Standing in Qiyam
  const standing = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.38 });
  assert.equal(classifyPose(standing, matCal, screenLightContext), "standing");

  // 2. Bowing in Ruku
  const bowing = upperBodyLandmarks({ headY: 0.48, shoulderY: 0.50 });
  assert.equal(classifyPose(bowing, matCal, screenLightContext), "bow");

  // 3. Prostrating in Sajdah: Head low on floor near bottom of frame
  const prostrating = upperBodyLandmarks({ headY: 0.72, shoulderY: 0.65 });
  assert.equal(classifyPose(prostrating, matCal, screenLightContext), "sajdah", "Pose-based sajdah must be detected even with screen light on");

  // Verify counter session over full prolonged prostrations (>5000ms in Sujud)
  const counter = new RakatCounter(2, { adaptive: true });
  counter.observe("standing", 1000);
  counter.observe("standing", 1800);
  assert.equal(counter.phase, "bow");

  counter.observe("bow", 2500);
  counter.observe("bow", 3200);

  // Enter Sajdah 1
  counter.observe("sajdah", 4000);
  counter.observe("sajdah", 4700);
  assert.equal(counter.sajdahs, 1);
  assert.equal(counter.phase, "between");

  // Camera occluded, but a supported proximity signal continues.
  for (let t = 5000; t <= 11000; t += 1000) {
    counter.observe("sajdah", t, { source: "proximity" });
    assert.equal(counter.paused, false, `Supported proximity remains usable at ${t}ms`);
  }
  assert.equal(counter.sajdahs, 1);

  // Sit up into Jalsah
  counter.observe("sitting", 12000);
  counter.observe("sitting", 12800);
  assert.equal(counter.phase, "secondSajdah");

  // Enter Sajdah 2
  counter.observe("sajdah", 13600);
  counter.observe("sajdah", 14300);
  assert.equal(counter.sajdahs, 2);
  assert.equal(counter.phase, "exit");

  // Prolonged second sajdah with continued proximity support.
  for (let t = 15000; t <= 20000; t += 1000) {
    counter.observe("sajdah", t, { source: "proximity" });
    assert.equal(counter.paused, false, `Must NOT pause during second sajdah at ${t}ms`);
  }

  // Tashahhud / rise to Rakat 2
  counter.observe("sitting", 21000);
  counter.observe("sitting", 21800);
  assert.equal(counter.rakats.length, 1, "Rakat 1 must complete successfully");
  assert.equal(counter.sajdahs, 0);

  // Rakat 2
  counter.observe("standing", 22500);
  counter.observe("standing", 23200);
  counter.observe("bow", 24000);
  counter.observe("bow", 24700);
  counter.observe("sajdah", 25500);
  counter.observe("sajdah", 26200);
  assert.equal(counter.sajdahs, 1);

  counter.observe("sitting", 27000);
  counter.observe("sitting", 27700);

  counter.observe("sajdah", 28500);
  counter.observe("sajdah", 29200);
  assert.equal(counter.sajdahs, 2);

  // Final Tashahhud / completion
  counter.observe("sitting", 30000);
  counter.observe("sitting", 30700);
  assert.equal(counter.rakats.length, 2, "Both rakats completed successfully");
  assert.equal(counter.complete, true);
  assert.equal(counter.paused, false);
});

test("Scenario 17: Shia Qunoot in Rakat 2 (raising hands before face during standing) maintains standing posture", () => {
  const matCal = { mode: "mat", orientation: "flat", headY: 0.22 };
  
  // Qunoot posture: Standing upright, hands raised to chest/chin level (wrists near Y=0.32, head high at Y=0.22)
  const qunootPose = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.38, hipY: 0.65 });
  qunootPose[15] = { x: 0.45, y: 0.32, z: -0.1, visibility: 0.9 };
  qunootPose[16] = { x: 0.55, y: 0.32, z: -0.1, visibility: 0.9 };

  const posture = classifyPose(qunootPose, matCal, { mode: "mat", orientation: "flat" });
  assert.equal(posture, "standing", "Qunoot with raised hands must remain classified as standing");

  // Verify counter progression through Rakat 2 with Qunoot
  const counter = new RakatCounter(2, { adaptive: true });
  // Rakat 1
  counter.observe("standing", 1000);
  counter.observe("standing", 1800);
  counter.observe("bow", 2500);
  counter.observe("bow", 3200);
  counter.observe("sajdah", 4000);
  counter.observe("sajdah", 4700);
  counter.observe("sitting", 5400);
  counter.observe("sitting", 5600);
  counter.observe("sajdah", 6100);
  counter.observe("sajdah", 6800);
  counter.observe("standing", 7500);
  counter.observe("standing", 8200);
  assert.equal(counter.rakats.length, 1);

  // Rakat 2: Recitation in standing
  counter.observe("standing", 9000);
  counter.observe("standing", 9800);

  // Qunoot: 8 seconds of hands raised before face in supplication
  for (let t = 10500; t <= 18500; t += 1000) {
    counter.observe("standing", t);
    assert.equal(counter.paused, false);
    assert.equal(counter.phase, "bow");
  }

  // Bow after Qunoot
  counter.observe("bow", 19500);
  counter.observe("bow", 20200);
  counter.observe("sajdah", 21000);
  counter.observe("sajdah", 21700);
  counter.observe("sitting", 22500);
  counter.observe("sitting", 22700);
  counter.observe("sajdah", 23200);
  counter.observe("sajdah", 23900);
  counter.observe("sitting", 24600);
  counter.observe("sitting", 25300);

  assert.equal(counter.rakats.length, 2);
  assert.equal(counter.complete, true);
});


// ─── Regression tests for v0.1.14 feedback fixes ─────────────────────────────

test("Regression: high-confidence floor reflection on S24 Ultra (floor-tilted placement) is not flagged as multiple people", () => {
  // Replay: Galaxy S24 Ultra placed flat on prostration mat (floor-tilted).
  // The high-res front camera captures a specular reflection on the glossy floor
  // that MediaPipe assigns high landmark confidence to — scores both above 20,
  // gap is within the old 1.5 threshold, triggering the false multiple-person pause.
  const worshipper = upperBodyLandmarks({ headY: 0.20, shoulderY: 0.38 });
  // Give all visible worshipper landmarks high confidence
  for (let i = 0; i <= 24; i++) {
    if (worshipper[i]) worshipper[i].visibility = 0.92;
  }

  // Floor reflection: anchored to the bottom of the frame, centroid Y ~0.88
  const floorReflection = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.88, z: 0, visibility: 0.80 }));
  floorReflection[0]  = { x: 0.50, y: 0.86, z: 0, visibility: 0.82 };
  floorReflection[11] = { x: 0.44, y: 0.89, z: 0, visibility: 0.79 };
  floorReflection[12] = { x: 0.56, y: 0.89, z: 0, visibility: 0.78 };
  floorReflection[23] = { x: 0.46, y: 0.92, z: 0, visibility: 0.74 };
  floorReflection[24] = { x: 0.54, y: 0.92, z: 0, visibility: 0.73 };

  const { pose, isMultiple } = selectPrimaryPose([worshipper, floorReflection]);
  assert.equal(isMultiple, false,
    "High-confidence floor reflection from S24 Ultra floor-tilted placement must NOT trigger multiple-person pause");
  assert.ok(pose, "Worshipper pose must be returned as primary");

  // Primary pose must be the worshipper (centroid Y near top), not the reflection (centroid Y near bottom)
  const headY = pose[0]?.y ?? 1;
  assert.ok(headY < 0.5,
    "Selected primary pose must be the real worshipper (head near top of frame), not the floor reflection");
});

test("Regression: two high-confidence equally-scored poses at similar Y are still flagged as genuine multiple people", () => {
  // Verify the fix doesn't accidentally suppress a real two-person scenario.
  function fullBodyLandmarks(xOffset) {
    const p = Array.from({ length: 33 }, () => ({ x: 0.5 + xOffset, y: 0.5, z: 0, visibility: 0.88 }));
    p[0]  = { x: 0.5 + xOffset, y: 0.15, z: 0, visibility: 0.90 };
    p[11] = { x: 0.4 + xOffset, y: 0.35, z: 0, visibility: 0.88 };
    p[12] = { x: 0.6 + xOffset, y: 0.35, z: 0, visibility: 0.88 };
    p[23] = { x: 0.45 + xOffset, y: 0.55, z: 0, visibility: 0.85 };
    p[24] = { x: 0.55 + xOffset, y: 0.55, z: 0, visibility: 0.85 };
    p[25] = { x: 0.44 + xOffset, y: 0.72, z: 0, visibility: 0.80 };
    p[26] = { x: 0.56 + xOffset, y: 0.72, z: 0, visibility: 0.80 };
    p[27] = { x: 0.43 + xOffset, y: 0.88, z: 0, visibility: 0.75 };
    p[28] = { x: 0.57 + xOffset, y: 0.88, z: 0, visibility: 0.75 };
    return p;
  }
  const person1 = fullBodyLandmarks(-0.25);
  const person2 = fullBodyLandmarks(+0.25);

  const { pose, isMultiple } = selectPrimaryPose([person1, person2]);
  assert.equal(isMultiple, true,
    "Two side-by-side full-body poses with similar scores AND similar Y centroids must still be flagged as genuine multiple people");
  assert.equal(pose, null, "No single pose must be returned when genuinely multiple people are detected");
});

test("Regression: exit phase does not complete rakat on bow or unknown — only sitting or standing", () => {
  // Replay: session where 2 sajdahs were counted correctly but rakat stayed 0
  // because bow/unknown noise during push-up incorrectly triggered the exit.
  const counter = new RakatCounter(2, { adaptive: true });

  // Establish standing
  counter.observe("standing", 1000);
  counter.observe("standing", 1700);
  assert.equal(counter.phase, "bow");

  // Direct sajdah path (floor-tilted — no separate bow phase seen)
  counter.observe("sajdah", 2400);
  counter.observe("sajdah", 3100);
  assert.equal(counter.sajdahs, 1);
  assert.equal(counter.phase, "between");

  // Jalsah separator (sitting or standing viewed from mat)
  counter.observe("sitting", 3800);
  counter.observe("sitting", 4500);
  assert.equal(counter.phase, "secondSajdah");

  counter.observe("sajdah", 5200);
  counter.observe("sajdah", 5900);
  assert.equal(counter.sajdahs, 2);
  assert.equal(counter.phase, "exit");

  // Bow noise during push-up must NOT complete the rakat
  counter.observe("bow", 6600);
  assert.equal(counter.rakats.length, 0, "bow during exit must not prematurely complete a rakat");
  assert.equal(counter.phase, "exit", "phase must stay in exit after spurious bow");

  // Unknown noise must NOT complete the rakat
  // (observe ignores unknown by returning early in the dwell guard)
  counter.observe("unknown", 7300);
  assert.equal(counter.rakats.length, 0, "unknown during exit must not complete a rakat");

  // Clean standing completes the rakat
  counter.observe("standing", 8100);
  counter.observe("standing", 8800);
  assert.equal(counter.rakats.length, 1, "Rakat must complete once clean standing is observed in exit phase");
  assert.equal(counter.sajdahs, 0);
});

test("Regression: clean sitting in exit phase completes rakat for final Tashahhud", () => {
  const counter = new RakatCounter(2, { adaptive: true });

  counter.observe("standing", 1000);
  counter.observe("standing", 1700);
  counter.observe("sajdah", 2400);
  counter.observe("sajdah", 3100);
  counter.observe("standing", 3800);
  counter.observe("standing", 4000);
  counter.observe("sajdah", 4500);
  counter.observe("sajdah", 5200);
  assert.equal(counter.phase, "exit");

  // Sitting (Tashahhud) should complete the rakat
  counter.observe("sitting", 6000);
  counter.observe("sitting", 6700);
  assert.equal(counter.rakats.length, 1, "Sitting in exit phase must complete the rakat");
  assert.equal(counter.complete, false, "One rakat done, second still needed");
});

test("Regression: Mat Mode classifies sitting upright when faceScale is estimated from landmarks without context.faceScale override", () => {
  const matCal = { mode: "mat", orientation: "flat", headY: 0.18 };

  // Sitting landmarks on the floor: head is upright above shoulders, face is close to camera
  const sitting = upperBodyLandmarks({ headY: 0.45, shoulderY: 0.65 });
  // Add ear landmarks to sitting pose reflecting 0.7m close-up distance on prayer mat (ears span 0.18)
  sitting[7] = { x: 0.41, y: 0.45, visibility: 0.9 };
  sitting[8] = { x: 0.59, y: 0.45, visibility: 0.9 };

  // Must classify as sitting even when NO context.faceScale is provided!
  const posture = classifyPose(sitting, matCal, { mode: "mat", orientation: "flat" });
  assert.equal(posture, "sitting", "Sitting upright in Mat Mode must classify as sitting using auto-estimated landmarks");
});

test("Regression: Replay feedback d3e8ab25 - 2-Rakat prayer with 4 Sajdahs and final Tashahhud completes Rakat 2", () => {
  // Replay exact user transition sequence from feedback reports d3e8ab25 and a55a249b
  const s = namazSession(2);

  // Cold start & Rakat 1 Qiyam
  s.hold("standing", 1200);
  assert.equal(s.counter.phase, "bow");

  // Rakat 1 Sajdah 1
  s.hold("sajdah", 1200);
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");

  // Rakat 1 Jalsah (sitting/upright)
  s.hold("sitting", 800);
  assert.equal(s.counter.phase, "secondSajdah");

  // Rakat 1 Sajdah 2
  s.hold("sajdah", 1200);
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  // Rise to stand for Rakat 2
  s.hold("standing", 1000);
  assert.equal(s.counter.rakats.length, 1, "Rakat 1 must be completed");
  assert.equal(s.counter.sajdahs, 0);

  // Rakat 2 Sajdah 1
  s.hold("sajdah", 1200);
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between");

  // Rakat 2 Jalsah
  s.hold("sitting", 800);
  assert.equal(s.counter.phase, "secondSajdah");

  // Rakat 2 Sajdah 2
  s.hold("sajdah", 1200);
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  // Final Tashahhud: user sits upright in front of camera
  s.hold("sitting", 1000);
  assert.equal(s.counter.rakats.length, 2, "Rakat 2 must complete upon Tashahhud sitting!");
  assert.equal(s.counter.complete, true, "Both 2 Rakats must be fully completed!");
});

test("Regression: stopping cannot complete a cycle without observed exit evidence", () => {
  const counter = new RakatCounter(2, { adaptive: true });

  // Rakat 1 completed
  counter.rakats.push({ sajdahs: 2 });

  // Rakat 2 in progress: both sajdahs finished, waiting in exit phase
  counter.sajdahs = 2;
  counter.phase = "exit";

  assert.equal(counter.rakats.length, 1);
  assert.equal(counter.complete, false);

  // User finishes prayer and taps Stop
  counter.pause("Camera stopped");

  assert.equal(counter.rakats.length, 1, "Only the completed estimate is retained");
  assert.equal(counter.sajdahs, 2, "Partial sajdahs remain visible for review");
  assert.equal(counter.complete, false);
});

test("Regression: two people in room with unequal scores are correctly detected as multiple people", () => {
  // Person 1 (praying): front and center, high visibility score (~20)
  const person1 = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.40 });
  for (let i = 0; i <= 24; i++) {
    if (person1[i]) person1[i].visibility = 0.90;
  }

  // Person 2 (second person in room): standing to the left/behind, lower visibility score (~12)
  const person2 = Array.from({ length: 33 }, () => ({ x: 0.2, y: 0.35, z: 0, visibility: 0.50 }));
  person2[0] = { x: 0.2, y: 0.18, z: 0, visibility: 0.70 };
  person2[11] = { x: 0.15, y: 0.32, z: 0, visibility: 0.65 };
  person2[12] = { x: 0.25, y: 0.32, z: 0, visibility: 0.65 };
  person2[23] = { x: 0.18, y: 0.55, z: 0, visibility: 0.60 };
  person2[24] = { x: 0.22, y: 0.55, z: 0, visibility: 0.60 };

  const { pose, isMultiple } = selectPrimaryPose([person1, person2]);
  assert.equal(isMultiple, true, "Must flag multiple people when two real people are in frame, even if scores differ");
  assert.equal(pose, null);
});

test("Regression: setup calibration rejects sitting pose on mat mode and only passes when standing upright", () => {
  // Sitting pose on mat (head is low in frame: headY = 0.55)
  const sitting = upperBodyLandmarks({ headY: 0.55, shoulderY: 0.72 });
  const sittingCal = standingCalibration(sitting, { allowAdaptive: true, orientation: "flat" });
  assert.equal(sittingCal, null, "Setup calibration must NOT pass while the user is sitting on the floor");

  // Standing upright in Qiyam (head is high in frame: headY = 0.22)
  const standing = upperBodyLandmarks({ headY: 0.22, shoulderY: 0.40 });
  const standingCal = standingCalibration(standing, { allowAdaptive: true, orientation: "flat" });
  assert.ok(standingCal, "Setup calibration must succeed when user stands upright");
  assert.equal(standingCal.mode, "mat");
  assert.equal(standingCal.headY, 0.22);
});


test("Regression: standing at normal distance (headY = 0.42) calibrates in Mat Mode and classifies as standing, not sitting", () => {
  const standing = upperBodyLandmarks({ headY: 0.42, shoulderY: 0.58 });
  const cal = standingCalibration(standing, { allowAdaptive: true, mode: "mat", orientation: "flat" });
  assert.ok(cal, "Standing at headY = 0.42 must successfully calibrate in Mat Mode");
  assert.equal(cal.mode, "mat");

  const posture = classifyPose(standing, cal, { mode: "mat", orientation: "flat" });
  assert.equal(posture, "standing", "Standing upright at headY = 0.42 must classify as standing, NEVER sitting");
});

test("Regression: floor reflection during prostration/sitting does not trigger false multiple people", () => {
  // Worshipper in sajdah on the floor (centroidY ~0.72, noseY ~0.78)
  const worshipperInSajdah = upperBodyLandmarks({ headY: 0.78, shoulderY: 0.70 });
  for (let i = 0; i <= 24; i++) {
    if (worshipperInSajdah[i]) worshipperInSajdah[i].visibility = 0.90;
  }

  // Reflection on glossy floor beneath the worshipper (centroidY ~0.88, noseY ~0.85)
  const floorReflection = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.88, z: 0, visibility: 0.80 }));
  floorReflection[0] = { x: 0.5, y: 0.85, z: 0, visibility: 0.82 };
  floorReflection[11] = { x: 0.45, y: 0.88, z: 0, visibility: 0.78 };
  floorReflection[12] = { x: 0.55, y: 0.88, z: 0, visibility: 0.78 };
  floorReflection[23] = { x: 0.47, y: 0.90, z: 0, visibility: 0.75 };
  floorReflection[24] = { x: 0.53, y: 0.90, z: 0, visibility: 0.75 };

  const { pose, isMultiple } = selectPrimaryPose([worshipperInSajdah, floorReflection]);
  assert.equal(isMultiple, false, "Floor reflection during prostration must NOT flag multiple people");
  assert.ok(pose, "Worshipper pose must be tracked");
});

test("Regression: phone on floor/mat records standing upright worshipper, starts rakat 1, and records full sequence", () => {
  // Standing upright 1.5-2m away in front of phone lying on floor/mat
  // Landmarks have headY: 0.44, shoulderY: 0.60, shoulderSpan: 0.30 (realistic for 1.8m distance)
  const standingPose = upperBodyLandmarks({ headY: 0.44, shoulderY: 0.60 });
  standingPose[11] = { x: 0.35, y: 0.60, z: 0, visibility: 0.85 };
  standingPose[12] = { x: 0.65, y: 0.60, z: 0, visibility: 0.85 };

  // 1. With DEFAULT_MAT_CALIBRATION:
  const postureDefault = classifyPose(standingPose, DEFAULT_MAT_CALIBRATION);
  assert.equal(postureDefault, "standing", "Must classify as standing with DEFAULT_MAT_CALIBRATION");

  // 2. With adaptive standingCalibration:
  const cal = standingCalibration(standingPose, { allowAdaptive: true, mode: "mat", orientation: "flat" });
  assert.ok(cal, "Must calibrate from standing pose on floor mat");
  const postureCalibrated = classifyPose(standingPose, cal);
  assert.equal(postureCalibrated, "standing", "Must classify as standing with adaptive mat calibration");

  // 3. Counter starts recording Rakat immediately upon standing
  const s = namazSession(2);
  assert.equal(s.counter.phase, "standing");
  assert.equal(s.counter.hasStood, false);

  s.hold("standing", 500);
  assert.equal(s.counter.hasStood, true, "Worshipper standing upright must be recorded as having stood (Qiyam)");
  assert.equal(s.counter.phase, "bow", "Counter must advance to waiting for ruku");
  assert.equal(s.counter.observed.qiyam, true);

  // Bow (Ruku)
  s.hold("bow", 600);
  assert.equal(s.counter.phase, "upright", "Counter must advance to waiting for standing (Qaumah)");
  assert.equal(s.counter.observed.ruku, true);

  // Stand upright (Qaumah)
  s.hold("standing", 500);
  assert.equal(s.counter.phase, "firstSajdah", "Counter must advance to waiting for first sajdah");
  assert.equal(s.counter.observed.qaumah, true);

  // First Sajdah
  s.hold("sajdah", 800);
  assert.equal(s.counter.sajdahs, 1);
  assert.equal(s.counter.phase, "between", "Counter must advance to sitting between sajdahs");

  // Sitting (Jalsah)
  s.hold("sitting", 500);
  assert.equal(s.counter.phase, "secondSajdah");
  assert.equal(s.counter.observed.jalsah, true);

  // Second Sajdah
  s.hold("sajdah", 800);
  assert.equal(s.counter.sajdahs, 2);
  assert.equal(s.counter.phase, "exit");

  // Stand up for Rakat 2
  s.hold("standing", 500);
  assert.equal(s.counter.rakats.length, 1, "Rakat 1 must be completed and recorded");
  assert.equal(s.counter.rakats[0].quality, "sequence-observed");
  assert.equal(s.counter.phase, "bow", "Rakat 2 begins in Qiyam waiting for ruku");
});

test("Regression: Flat-on-Mat 2-rakat prayer completes without standing in frame via PoseEvidence + occlusion", async () => {
  const { PoseEvidence } = await import("../web/rakat/sensors.mjs");
  const evidence = new PoseEvidence();
  const counter = new RakatCounter(2, { adaptive: true, matMode: true });
  let time = 0;

  const step = (points, sensors, durationMs) => {
    for (let elapsed = 0; elapsed <= durationMs; elapsed += 100) {
      time += 100;
      const sig = evidence.observe(points, DEFAULT_MAT_CALIBRATION, { ...sensors, settled: time >= 1000 }, time);
      counter.observe(sig.posture, time, sig);
    }
  };

  // Establish bright ceiling baseline for 2.1s while out of frame in Qiyam
  step(null, { luminance: 150 }, 2100);
  // Stay out of frame in Qiyam for 20s
  step(null, { luminance: 150 }, 20000);
  assert.equal(counter.paused, false);
  assert.equal(counter.phase, "bow");

  for (let rakat = 0; rakat < 2; rakat++) {
    // Wait >1.5s on Rakat 2 exit cooldown before next prostration
    if (rakat > 0) step(null, { luminance: 150 }, 1600);
    // Sajdah 1 (head covers flat camera -> luminance drops deeply, held >= 700ms)
    step(null, { luminance: 25 }, 900);
    assert.equal(counter.sajdahs, 1);
    // Rise to Jalsah (luminance brightens -> released, held >= 450ms)
    step(null, { luminance: 150 }, 800);
    // Sajdah 2 (luminance drops deeply again, held >= 700ms)
    step(null, { luminance: 25 }, 900);
    assert.equal(counter.sajdahs, 2);
    // Rise for Tashahhud / standing out of frame (luminance brightens)
    step(null, { luminance: 150 }, 800);
  }

  assert.equal(counter.rakats.length, 2);
  assert.equal(counter.complete, true);
  assert.equal(counter.paused, false);
});
