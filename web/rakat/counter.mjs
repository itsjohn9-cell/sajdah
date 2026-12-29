export const POSTURES = ["standing", "bow", "sajdah", "sitting", "unknown"];

export const DEFAULT_MAT_CALIBRATION = {
  mode: "mat",
  headY: 0.35,
  shoulderY: 0.52,
  torsoSpan: 0.17,
  faceScale: 0.15,
};

// Adaptive counts can be pair-based estimates; only observed phases are verified.
export class RakatCounter {
  constructor(target = 2, options = {}) {
    if (![2, 3, 4].includes(target)) throw new Error("Invalid rakat target");
    this.target = target;
    this.adaptive = Boolean(options.adaptive);
    this.matMode = Boolean(options.matMode);
    if (this.matMode) this.adaptive = true;
    this.rakats = [];
    this.sajdahs = 0;
    this.phase = this.matMode ? "bow" : "standing";
    this.candidate = "unknown";
    this.since = 0;
    this.lastStable = "unknown";
    this.hasStood = this.matMode;
    this.paused = false;
    this.reason = "";
    this.lastTime = null;
    this.lastSajdahTime = null;
    this.lastSeparatorTime = null;
    this.lastCycleCompleteTime = null;
    this.observed = {};
    this.sources = new Set();
    this.pendingSajdah = null;
    this.pendingSeparator = null;
  }

  get complete() { return this.rakats.length === this.target; }

  observe(posture, time, evidence = {}) {
    if (!POSTURES.includes(posture) || !Number.isFinite(time) || time < 0 ||
        (this.lastTime !== null && time <= this.lastTime)) {
      throw new Error("Invalid posture observation");
    }
    if (this.paused || this.complete) return;
    const maxGap = this.matMode ? Infinity : (this.adaptive ? 3500 : 1500);
    if (this.lastTime !== null && time - this.lastTime > maxGap) {
      this.pause("Camera frames were interrupted. Review the current rakat.");
      return;
    }
    this.lastTime = time;
    const candidate = this.adaptive && posture === "unknown" && evidence.released === true
      ? "released" : posture;
    const isMatSepCandidate = this.matMode &&
      (this.phase === "between" || this.phase === "exit") &&
      (candidate === "sitting" || candidate === "standing" || candidate === "released");
    if (candidate === "sajdah") {
      if (this.candidate === "sajdah") {
        this.pendingSajdah = { activeMs: time - this.since, lastTime: time };
      } else if (this.matMode && this.pendingSajdah && this.lastStable !== "sajdah" &&
                 time - this.pendingSajdah.lastTime <= 400) {
        // Bridge brief (<= 400ms) landmark dropouts during a real floor-mat Sajdah without counting dark gap time.
        this.candidate = "sajdah";
        this.since = time - this.pendingSajdah.activeMs;
        this.pendingSajdah.lastTime = time;
      } else {
        this.candidate = "sajdah";
        this.since = time;
        this.pendingSajdah = { activeMs: 0, lastTime: time };
      }
      if (this.pendingSeparator && (!this.matMode || time - this.pendingSeparator.lastTime > 400)) {
        this.pendingSeparator = null;
      }
    } else if (isMatSepCandidate) {
      if (this.candidate === candidate) {
        this.pendingSeparator = { activeMs: time - this.since, lastTime: time, posture: candidate };
      } else if (this.pendingSeparator && time - this.pendingSeparator.lastTime <= 400) {
        // Bridge brief (<= 400ms) dropouts or pose jitter while rising into Jalsah / Tashahhud
        this.candidate = candidate;
        this.since = time - this.pendingSeparator.activeMs;
        this.pendingSeparator.lastTime = time;
        this.pendingSeparator.posture = candidate;
      } else {
        this.candidate = candidate;
        this.since = time;
        this.pendingSeparator = { activeMs: 0, lastTime: time, posture: candidate };
      }
      this.pendingSajdah = null;
    } else {
      if (candidate !== this.candidate) {
        this.candidate = candidate;
        this.since = time;
      }
      const keepSajdahAcrossTransientJitter = this.matMode && this.pendingSajdah &&
        candidate !== "standing" && candidate !== "released" &&
        time - this.pendingSajdah.lastTime <= 400;
      if (!keepSajdahAcrossTransientJitter) {
        this.pendingSajdah = null;
      }
      const keepSeparatorAcrossJitter = this.matMode && (this.phase === "between" || this.phase === "exit") &&
        this.pendingSeparator && time - this.pendingSeparator.lastTime <= 400;
      if (!keepSeparatorAcrossJitter) {
        this.pendingSeparator = null;
      }
    }
    if (candidate === "unknown") {
      const unknownTimeout = this.matMode ? Infinity : (this.adaptive ? 4000 : 1000);
      if (time - this.since >= unknownTimeout) {
        this.pause("Body tracking lost. Reposition and restart the current rakat.");
      }
      return;
    }
    const isMatSeparator = isMatSepCandidate;
    const dwell = this.adaptive
      ? (posture === "sajdah"
          ? (evidence.source === "occlusion" ? 700 : 400)
          : (isMatSeparator ? 350 : 200))
      : 600;
    if (time - this.since < dwell || this.lastStable === candidate) return;

    const sajdah1InCooldown = this.matMode &&
      (this.phase === "standing" || this.phase === "bow" || this.phase === "upright" || this.phase === "firstSajdah") &&
      this.lastCycleCompleteTime !== null && time - this.lastCycleCompleteTime < 1500;
    const sajdah2InCooldown = this.adaptive &&
      this.phase === "secondSajdah" &&
      ((this.lastSajdahTime !== null && time - this.lastSajdahTime < (this.matMode ? 1200 : 600)) ||
       (this.matMode && this.lastSeparatorTime !== null && time - this.lastSeparatorTime < 200));
    if (candidate === "sajdah" && (sajdah1InCooldown || sajdah2InCooldown)) {
      this.since = time;
      this.pendingSajdah = null;
      return;
    }

    this.lastStable = candidate;
    this.pendingSajdah = null;
    this.pendingSeparator = null;

    if (this.adaptive) {
      const cameraObserved = !evidence.source || evidence.source === "camera";
      const startSajdah = () => {
        this.sajdahs = 1;
        this.observed.sajdah1 = cameraObserved;
        this.sources.add(evidence.source || "camera");
        this.lastSajdahTime = time;
        this.phase = "between";
      };
      switch (this.phase) {
        case "standing":
          if (posture === "standing") {
            this.hasStood = true;
            this.observed.qiyam = cameraObserved;
            this.phase = "bow";
          } else if (this.hasStood && posture === "bow") {
            this.observed.ruku = cameraObserved;
            this.phase = "upright";
          } else if (this.hasStood && posture === "sajdah") {
            startSajdah();
          }
          break;
        case "bow":
          if (posture === "standing" && this.matMode) {
            this.observed.qiyam = cameraObserved;
          } else if (posture === "bow") {
            this.observed.ruku = cameraObserved;
            this.phase = "upright";
          } else if (posture === "sajdah" && this.hasStood) {
            startSajdah();
          }
          break;
        case "upright":
          if (posture === "standing") {
            this.observed.qaumah = cameraObserved;
            this.phase = "firstSajdah";
          } else if (posture === "sajdah") {
            startSajdah();
          }
          break;
        case "firstSajdah":
          if (posture === "sajdah") startSajdah();
          break;
        case "between":
          if (posture === "sitting" || posture === "standing" || candidate === "released") {
            this.observed.jalsah = posture === "sitting" && cameraObserved;
            if (candidate === "released") this.sources.add(evidence.source === "occlusion" ? "occlusion" : "proximity");
            this.lastSeparatorTime = time;
            this.phase = "secondSajdah";
          }
          break;
        case "secondSajdah":
          if (posture === "sajdah") {
            this.sajdahs = 2;
            this.observed.sajdah2 = cameraObserved;
            this.sources.add(evidence.source || "camera");
            this.lastSajdahTime = time;
            this.phase = "exit";
          }
          break;
        case "exit":
          if (posture === "sitting" || posture === "standing" || candidate === "released") {
            this.observed.exit = candidate !== "released" && cameraObserved;
            if (candidate === "released") this.sources.add(evidence.source === "occlusion" ? "occlusion" : "proximity");
            const observed = Object.fromEntries(
              ["qiyam", "ruku", "qaumah", "sajdah1", "jalsah", "sajdah2", "exit"]
                .map(phase => [phase, this.observed[phase] === true]),
            );
            this.rakats.push({
              sajdahs: 2, observed, sources: [...this.sources],
              quality: Object.values(observed).every(Boolean) ? "sequence-observed" : "sajdah-pair",
            });
            this.sajdahs = 0;
            this.hasStood = this.matMode || posture === "standing";
            this.phase = (this.matMode || posture === "standing") ? "bow" : "standing";
            this.lastCycleCompleteTime = time;
            this.lastSeparatorTime = null;
            this.observed = posture === "standing" ? { qiyam: cameraObserved } : {};
            this.sources.clear();
          }
          break;
      }
      return;
    }

    const allowed = {
      standing: ["standing", "sitting"],
      bow: ["standing", "bow"],
      upright: ["bow", "standing"],
      firstSajdah: ["standing", "sitting", "sajdah"],
      between: ["sajdah", "sitting"],
      secondSajdah: ["sitting", "sajdah"],
      exit: ["sajdah", "sitting", "standing"],
    };
    if (!allowed[this.phase].includes(posture)) {
      this.pause("Unexpected posture order. Review estimates and restart the current rakat.");
      return;
    }
    const advance = (expected, next) => {
      if (posture === expected) this.phase = next;
    };
    switch (this.phase) {
      case "standing": advance("standing", "bow"); break;
      case "bow": advance("bow", "upright"); break;
      case "upright": advance("standing", "firstSajdah"); break;
      case "firstSajdah":
        if (posture === "sajdah") {
          this.sajdahs = 1;
          this.phase = "between";
        }
        break;
      case "between": advance("sitting", "secondSajdah"); break;
      case "secondSajdah":
        if (posture === "sajdah") {
          this.sajdahs = 2;
          this.phase = "exit";
        }
        break;
      case "exit":
        if (posture === "sitting" || posture === "standing") {
          this.rakats.push({ sajdahs: 2 });
          this.sajdahs = 0;
          this.phase = posture === "standing" ? "bow" : "standing";
        }
        break;
    }
  }

  pause(reason) {
    this.paused = true;
    this.reason = reason;
  }

  restartCurrent() {
    this.sajdahs = 0;
    this.phase = this.matMode ? "bow" : "standing";
    this.candidate = this.lastStable = "unknown";
    this.lastTime = null;
    this.since = 0;
    this.lastSajdahTime = null;
    this.lastSeparatorTime = null;
    this.lastCycleCompleteTime = null;
    this.hasStood = this.matMode;
    this.observed = {};
    this.sources.clear();
    this.pendingSajdah = null;
    this.pendingSeparator = null;
    this.paused = false;
    this.reason = "";
  }

  beginMatMode() {
    this.adaptive = true;
    this.matMode = true;
    this.restartCurrent();
  }

  undoRakat() {
    this.rakats.pop();
    this.restartCurrent();
  }

}

export function visible(point, minConfidence = 0.65) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x > 0.02 && point.x < 0.98 && point.y > 0.02 && point.y < 0.98 &&
    Number.isFinite(point.visibility) && point.visibility >= minConfidence &&
    point.visibility <= 1;
}

function features(points) {
  if (!Array.isArray(points)) return null;
  // Both sides must be visible for full-body tracking
  const indices = [0, 11, 12, 23, 24, 25, 26, 27, 28];
  if (!indices.every(i => visible(points[i]))) return null;
  const midpoint = (a, b) => ({
    x: (points[a].x + points[b].x) / 2,
    y: (points[a].y + points[b].y) / 2,
  });
  return {
    head: points[0],
    shoulder: midpoint(11, 12),
    hip: midpoint(23, 24),
    knee: midpoint(25, 26),
    ankle: midpoint(27, 28),
  };
}

export function sideFeatures(points, minConfidence = 0.55) {
  if (!Array.isArray(points)) return null;
  const isVis = i => visible(points[i], minConfidence);
  if (!isVis(0)) return null;
  const leftVis = [11, 23, 25, 27].every(isVis);
  const rightVis = [12, 24, 26, 28].every(isVis);
  if (!leftVis && !rightVis) return null;
  const side = leftVis ? "left" : "right";
  const [sIdx, hIdx, kIdx, aIdx] = leftVis ? [11, 23, 25, 27] : [12, 24, 26, 28];
  const height = points[aIdx].y - points[0].y;
  return {
    side,
    head: points[0],
    shoulder: points[sIdx],
    hip: points[hIdx],
    knee: points[kIdx],
    ankle: points[aIdx],
    height,
  };
}

export function upperFeatures(points, minConfidence = 0.55) {
  if (!Array.isArray(points)) return null;
  const isVis = i => visible(points[i], minConfidence);
  if (!isVis(0)) return null;
  const lShoulder = isVis(11);
  const rShoulder = isVis(12);
  if (!lShoulder && !rShoulder) return null;
  const shoulder = lShoulder && rShoulder
    ? { x: (points[11].x + points[12].x) / 2, y: (points[11].y + points[12].y) / 2 }
    : lShoulder ? points[11] : points[12];
  const lHip = isVis(23);
  const rHip = isVis(24);
  const hip = lHip && rHip
    ? { x: (points[23].x + points[24].x) / 2, y: (points[23].y + points[24].y) / 2 }
    : lHip ? points[23] : rHip ? points[24] : null;
  return { head: points[0], shoulder, hip };
}

export function detectOrientation(beta, _gamma) {
  if (!Number.isFinite(beta)) return "unknown";
  const absBeta = Math.abs(beta);
  if (absBeta <= 25) return "flat";
  if (beta > 25 && beta <= 75) return "inclined";
  if (beta > 75 && beta <= 105) return "upright";
  if (beta < -15) return "downward";
  return "tilted";
}

export function standingCalibration(points, options = {}) {
  if (options.allowAdaptive && (options.mode === "mat" || options.orientation === "flat")) {
    const mat = matCalibration(points);
    if (mat) return mat;
  }
  const f = features(points);
  if (f) {
    const height = f.ankle.y - f.head.y;
    if (height >= 0.3 && f.shoulder.y < f.hip.y - height * 0.15 &&
        f.hip.y < f.knee.y - height * 0.12 &&
        f.knee.y < f.ankle.y - height * 0.12 &&
        Math.abs(f.shoulder.x - f.ankle.x) <= height * 0.25) {
      return {
        mode: "full",
        height,
        hipY: f.hip.y,
        ankleY: f.ankle.y,
        headY: f.head.y,
        shoulderY: f.shoulder.y,
        torsoSpan: Math.abs(f.hip.y - f.shoulder.y),
      };
    }
  }

  if (options.allowAdaptive) {
    return adaptiveCalibration(points, options);
  }
  return null;
}

export function adaptiveCalibration(points, options = {}) {
  if (!points) return null;
  if (options.orientation === "flat" || options.mode === "mat") {
    const mat = matCalibration(points);
    if (mat) return mat;
  }

  const full = standingCalibration(points, { allowAdaptive: false });
  if (full) return full;

  // 3. Try side profile
  const side = sideFeatures(points);
  if (side && side.height >= 0.25 &&
      side.shoulder.y < side.hip.y &&
      side.hip.y < side.knee.y &&
      side.knee.y < side.ankle.y) {
    return {
      mode: "side",
      side: side.side,
      height: side.height,
      hipY: side.hip.y,
      ankleY: side.ankle.y,
      headY: side.head.y,
      shoulderY: side.shoulder.y,
      torsoSpan: Math.abs(side.hip.y - side.shoulder.y),
    };
  }

  // 4. Try upper body only (knees/ankles cut off by floor/camera angle)
  const up = upperFeatures(points);
  if (up && up.head && up.shoulder) {
    const span = up.shoulder.y - up.head.y;
    if (span >= 0.05 && (!up.hip || up.hip.y > up.shoulder.y + 0.05)) {
      return {
        mode: "upper",
        headY: up.head.y,
        shoulderY: up.shoulder.y,
        hipY: up.hip ? up.hip.y : null,
        torsoSpan: Math.max(span, 0.08),
      };
    }
  }

  return null;
}

function matCalibration(points) {
  const up = upperFeatures(points, 0.35);
  if (!up || up.head.y >= 0.52 || up.head.y >= up.shoulder.y - 0.04) return null;
  return {
    mode: "mat", headY: up.head.y, shoulderY: up.shoulder.y,
    torsoSpan: Math.max(up.shoulder.y - up.head.y, 0.08),
    faceScale: estimateFaceScale(points),
  };
}

export function estimateFaceScale(points) {
  if (!Array.isArray(points) || !points[0]) return 0;
  // Ear span (landmarks 7 & 8)
  if (visible(points[7], 0.25) && visible(points[8], 0.25)) {
    return Math.hypot(points[7].x - points[8].x, points[7].y - points[8].y) * 2.5;
  }
  // Eye span (landmarks 2 & 5) scaled to ear equivalent
  if (visible(points[2], 0.25) && visible(points[5], 0.25)) {
    return Math.hypot(points[2].x - points[5].x, points[2].y - points[5].y) * 5.0;
  }
  return 0;
}

export function classifyPose(points, calibration, context = {}) {
  if (!calibration) return "unknown";

  // Mode 1: Mat Mode (Phone lying flat or at prostration position on the mat)
  if (calibration.mode === "mat") {
    const up = upperFeatures(points, 0.30);
    const faceScale = Number.isFinite(context.faceScale)
      ? context.faceScale
      : estimateFaceScale(points);

    if (up && up.head) {
      // Torso is upright if head is clearly above shoulders
      const torsoUpright = up.shoulder && up.head.y < up.shoulder.y - 0.04;
      const uprightSittingSpan = up.shoulder && up.head.y < up.shoulder.y - 0.065;
      const closeupFace = context.allowHeadCloseup && faceScale >= 0.35;

      const span = calibration.torsoSpan || 0.16;
      const headDrop = Number.isFinite(calibration.headY) ? (up.head.y - calibration.headY) : 0;
      const sittingScale = Math.max(0.35, (calibration.faceScale || 0) * 1.6);

      // Upright posture with substantial head drop, very low posture, or close face is sitting (Jalsah / Tashahhud)
      const isSittingDrop = headDrop > Math.max(span * 1.0, 0.17) && up.head.y >= (calibration.headY || 0.35) + 0.15;
      const isSittingLow = up.head.y >= 0.58 && up.shoulder && up.shoulder.y >= 0.68;
      const isSittingClose = faceScale > 0 && faceScale > sittingScale;

      if (uprightSittingSpan && (isSittingDrop || isSittingLow || isSittingClose)) {
        return "sitting";
      }

      // Horizontal/overhead torso leaning forward is bow (Ruku), unless face is closeup near mat
      const isBow = !closeupFace && up.shoulder &&
        Math.abs(up.head.y - up.shoulder.y) < 0.095 &&
        up.head.y <= up.shoulder.y + 0.05 &&
        up.head.y < 0.55;
      if (isBow) {
        return "bow";
      }

      // Head descending to the mat at or below shoulder height, or very close overhead face, is sajdah
      // Must NOT have strong upright sitting torso separation
      const isSajdah = !uprightSittingSpan && (
        up.head.y >= 0.55 ||
        (up.shoulder && up.head.y >= up.shoulder.y - 0.05 && up.head.y >= 0.45) ||
        (calibration.headY && up.head.y >= calibration.headY + 0.22) ||
        faceScale >= 0.35
      );
      if (isSajdah) {
        return "sajdah";
      }
      return torsoUpright ? "standing" : "unknown";
    }

    if (points && points[0] && visible(points[0], 0.30) &&
        (points[0].y >= 0.55 || (context.allowHeadCloseup && faceScale >= 0.35))) {
      return "sajdah";
    }

    if (context.allowHeadCloseup && points &&
        visible(points[11], 0.35) && visible(points[12], 0.35) &&
        Math.hypot(points[11].x - points[12].x, points[11].y - points[12].y) >= 0.35) {
      return "sajdah";
    }

    return "unknown";
  }

  // Mode 2: Standard Full-Body Mode
  if (!calibration.mode || calibration.mode === "full") {
    if (![calibration.height, calibration.hipY, calibration.ankleY].every(Number.isFinite) ||
        calibration.height < 0.3 || calibration.height > 1 ||
        calibration.ankleY <= calibration.hipY) return "unknown";

    const f = features(points);
    if (f) {
      const h = calibration.height;
      if (Math.abs(f.ankle.y - calibration.ankleY) <= h * 0.16) {
        const torsoUpright = f.hip.y - f.shoulder.y > h * 0.14;
        const headNearHip = f.head.y > f.hip.y - h * 0.12;
        const hipLow = f.hip.y > calibration.hipY + h * 0.12;
        if (headNearHip && hipLow && f.head.y > calibration.hipY + h * 0.2) return "sajdah";
        if (torsoUpright && hipLow && f.hip.y > f.knee.y - h * 0.12) return "sitting";
        if (headNearHip && !hipLow && Math.abs(f.shoulder.y - f.hip.y) < h * 0.13) return "bow";
        if (torsoUpright && !hipLow && f.head.y < calibration.hipY - h * 0.2 && f.hip.y < f.knee.y - h * 0.12) return "standing";
      }
    }
    if (!context.allowPartial) return "unknown";
  }

  // Mode 3: Side-Profile Mode
  if (calibration.mode === "side" || context.allowPartial) {
    const sideF = sideFeatures(points);
    if (sideF) {
      const h = calibration.height || sideF.height;
      const refHipY = calibration.hipY ?? sideF.hip.y;
      const torsoUpright = sideF.hip.y - sideF.shoulder.y > h * 0.12;
      const headNearHip = sideF.head.y > sideF.hip.y - h * 0.14;
      const hipLow = sideF.hip.y > refHipY + h * 0.10;

      if (headNearHip && hipLow && sideF.head.y > refHipY + h * 0.18) return "sajdah";
      if (torsoUpright && hipLow && sideF.hip.y > sideF.knee.y - h * 0.12) return "sitting";
      if (headNearHip && !hipLow && Math.abs(sideF.shoulder.y - sideF.hip.y) < h * 0.14) return "bow";
      if (torsoUpright && !hipLow && sideF.head.y < refHipY - h * 0.15) return "standing";
    }
  }

  // Mode 4: Upper-Body Only Mode
  if (calibration.mode === "upper" || context.allowPartial) {
    const up = upperFeatures(points);
    if (up && calibration.headY !== undefined && calibration.torsoSpan) {
      const span = calibration.torsoSpan;
      const headDrop = up.head.y - calibration.headY;

      // In Sajdah, head is very close to ground/bottom of frame
      if (up.head.y > 0.70 && (headDrop > span * 1.8 || (up.shoulder && up.shoulder.y > 0.65))) {
        return "sajdah";
      }

      // In Bow (ruku), head and shoulders are horizontal at mid-height
      const torsoHorizontal = up.shoulder && Math.abs(up.shoulder.y - up.head.y) < span * 0.45;
      if (torsoHorizontal && headDrop > span * 0.6 && up.head.y <= 0.75) {
        return "bow";
      }

      // In Sitting, torso is upright but lower than standing
      const torsoUpright = up.shoulder && up.shoulder.y > up.head.y + span * 0.45;
      if (torsoUpright && headDrop > span * 0.6 && up.head.y <= 0.75) {
        return "sitting";
      }

      // In Standing, head is high and torso is upright
      if (headDrop < span * 0.5 && torsoUpright) {
        return "standing";
      }
    }
  }

  return "unknown";
}

export function diagnosePlacement({
  points,
  numPoses = 0,
  lightingCondition = "unassessed",
  orientation = "unknown",
  pitch = 0,
  timeSinceLastDetection = 0,
  calibration: _calibration = null,
  isProstrating = false,
} = {}) {
  if (numPoses > 1) {
    return {
      severity: "warning",
      code: "multiple_people",
      message: "Multiple people detected in camera view. Ensure only one person praying is visible.",
      fix: "Position the camera so other people are out of frame.",
    };
  }

  if (lightingCondition === "dim" && !isProstrating) {
    return {
      severity: "warning",
      code: "dim_lighting",
      message: "Preview is mostly dark. Camera cannot track posture reliably.",
      fix: "Turn on room lighting or tap 'Turn screen light on'. Keep the phone beside, not under, your prostration area.",
    };
  }
  if (lightingCondition === "uneven") {
    return {
      severity: "warning",
      code: "backlit",
      message: "Strong backlighting detected (lamp or window behind you). Your silhouette is darkened.",
      fix: "Turn to face the light or move the light source.",
    };
  }

  if (orientation === "downward" || pitch < -20) {
    return {
      severity: "warning",
      code: "tilted_down",
      message: "Phone is tilted downward facing the ground.",
      fix: "Tilt phone upward ~20°–30° toward where you stand to pray.",
    };
  }

  if (timeSinceLastDetection > 1500) {
    if (orientation === "flat" || (Number.isFinite(pitch) && Math.abs(pitch) <= 25)) {
      return {
        severity: "info",
        code: "mat_mode_guide",
        message: "Flat-mat view is not tracking a visible person.",
        fix: "Place phone beside the prostration area with the front camera facing up. Never place your forehead on the phone.",
      };
    }
    return {
      severity: "warning",
      code: "body_not_visible",
      message: "No person detected in camera view.",
      fix: "Step back 1–2 meters, tilt phone upward, or place phone flat on the mat in Mat Mode.",
    };
  }

  if (Array.isArray(points) && points[0]) {
    const head = points[0];
    if (head.y < 0.04) {
      return {
        severity: "info",
        code: "head_cut_off",
        message: "Your head is cut off at the top of the preview when standing.",
        fix: "Tilt phone slightly upward or step back 1 step.",
      };
    }
    if (head.x < 0.05 || head.x > 0.95) {
      return {
        severity: "info",
        code: "off_center",
        message: "You are standing near the edge of the camera view.",
        fix: "Step toward the center of the camera preview.",
      };
    }
  }

  return null;
}

export function filterValidPoses(poses) {
  if (!Array.isArray(poses) || poses.length === 0) return [];
  return poses.filter(landmarks => {
    if (!Array.isArray(landmarks) || landmarks.length < 13) return false;
    const nose = landmarks[0];
    const ls = landmarks[11];
    const rs = landmarks[12];
    const noseVis = (nose && Number.isFinite(nose.visibility)) ? nose.visibility : 0;
    const lsVis = (ls && Number.isFinite(ls.visibility)) ? ls.visibility : 0;
    const rsVis = (rs && Number.isFinite(rs.visibility)) ? rs.visibility : 0;
    const hasKeypoints = (lsVis >= 0.40 || rsVis >= 0.40) || (noseVis >= 0.60);
    if (!hasKeypoints) return false;

    let minX = 1, maxX = 0, minY = 1, maxY = 0, count = 0;
    for (let i = 0; i <= 24 && i < landmarks.length; i++) {
      const p = landmarks[i];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 1) > 0.25) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
        count++;
      }
    }
    if (count < 3) return false;
    return (maxX - minX > 0.08 || maxY - minY > 0.10);
  });
}

export function selectPrimaryPose(poses, options = {}) {
  const valid = filterValidPoses(poses);
  if (valid.length === 0) return { pose: null, isMultiple: false };
  if (valid.length === 1) return { pose: valid[0], isMultiple: false };

  const scored = valid.map(pose => {
    let score = 0;
    let centroidX = 0;
    let centroidY = 0;
    let centroidCount = 0;
    for (let i = 0; i <= 24 && i < pose.length; i++) {
      const p = pose[i];
      const vis = p?.visibility ?? 0;
      score += vis;
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && vis > 0.30) {
        centroidX += p.x;
        centroidY += p.y;
        centroidCount++;
      }
    }
    centroidX = centroidCount > 0 ? centroidX / centroidCount : 0.5;
    centroidY = centroidCount > 0 ? centroidY / centroidCount : 0.5;
    const noseY = (pose[0] && Number.isFinite(pose[0].y)) ? pose[0].y : centroidY;
    const noseX = (pose[0] && Number.isFinite(pose[0].x)) ? pose[0].x : centroidX;
    const up = upperFeatures(pose, 0.40);
    const upright = Boolean(up && up.shoulder && up.head.y < up.shoulder.y - 0.04);
    return { pose, score, centroidX, centroidY, noseX, noseY, upright };
  }).sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];

  // A secondary pose is a floor reflection / tile specular artefact ONLY if:
  // 1. It is directly underneath the primary worshipper (same horizontal column: dx < 0.15)
  // 2. Its keypoints are down on the floor tiles (centroidY > 0.70)
  // 3. Its head is at the bottom of the frame (noseY > 0.65) — a reflection does not have an upright head!
  // 4. The primary worshipper is positioned above it
  const isFloorReflection = (
    Math.abs(second.centroidX - top.centroidX) < 0.15 &&
    second.centroidY > 0.70 &&
    second.noseY > 0.65 &&
    second.centroidY > top.centroidY + 0.08
  );

  // If the second pose is merely a floor reflection, ignore it and track the worshipper:
  if (isFloorReflection) {
    return { pose: top.pose, isMultiple: false };
  }

  // If the second pose is a weak ghost detection (score < 5) while top is strong (score > 12):
  if (second.score < 5 && top.score > 12) {
    return { pose: top.pose, isMultiple: false };
  }

  // In Flat-on-Mat mode, close-range ceiling camera often spawns phantom limb/shadow secondary poses;
  // only flag multiple people when the second pose is a strong, distinct upright standing figure.
  if (options.matMode && (!second.upright || second.score < 7 || second.score < top.score * 0.70)) {
    return { pose: top.pose, isMultiple: false };
  }

  // Otherwise, there are multiple genuine people in the camera view!
  return { pose: null, isMultiple: true };
}
