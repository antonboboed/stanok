import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import occtWasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import "./style.css";

const WORLD_SCALE = 0.008;
const DEFAULT_ROLL_CONTOUR = [
  { x: -1, r: 1 }, { x: -0.75, r: 1 }, { x: -0.5, r: 1 }, { x: -0.25, r: 1 },
  { x: 0, r: 1 }, { x: 0.25, r: 1 }, { x: 0.5, r: 1 }, { x: 0.75, r: 1 }, { x: 1, r: 1 },
];
const PROFILE_PRESETS = {
  p: { profileWidth: 110, webWidth: 54, wallHeight: 15, lipWidth: 5, bendAngle: 55 },
  m: { profileWidth: 113, webWidth: 13, wallHeight: 12, lipWidth: 5, bendAngle: 55 },
  r: { profileWidth: 115, webWidth: 78, wallHeight: 15, lipWidth: 5, bendAngle: 60 },
  c: { profileWidth: 120, webWidth: 72, wallHeight: 16, lipWidth: 5, bendAngle: 72 },
  z: { profileWidth: 113, webWidth: 70, wallHeight: 15, lipWidth: 5, bendAngle: 60 },
};
const PROFILE_NAMES = { p: "П-ПРОФИЛЬ", m: "М-ПРОФИЛЬ", r: "R-ПРОФИЛЬ", c: "C-ПРОФИЛЬ", z: "Z-ПРОФИЛЬ" };
const INITIAL_STATE = {
  mode: "profile",
  source: "parametric",
  material: "galvanized",
  profileType: "p",
  stripWidth: 140,
  thickness: 0.45,
  stations: 7,
  stationPitch: 500,
  profileWidth: 110,
  webWidth: 54,
  wallHeight: 15,
  lipWidth: 5,
  bendAngle: 55,
  bendRadius: 1.5,
  rollDiameter: 55,
  rollGap: 0.65,
  selectedStage: 4,
  rollContour: DEFAULT_ROLL_CONTOUR,
};

function createInitialState() {
  return { ...INITIAL_STATE, rollContour: DEFAULT_ROLL_CONTOUR.map((point) => ({ ...point })) };
}

let state = createInitialState();
let scene;
let camera;
let renderer;
let controls;
let machineRoot;
let stripRoot;
let cadRoot;
let selectedMarker;
let selectedSlice;
let stationSprites = [];
let animatedRolls = [];
let currentStripPlaneY = 1.14;
let labelsVisible = true;
let isPlaying = false;
let playbackSpeed = 1;
let playbackAccumulator = 0;
let lastFrame = 0;
let toastTimer;
let modelRebuildTimer;
let occtPromise;
let activeCadFile = null;
let activeContourDrag = -1;
let targetProfileCache = null;
let baseTargetProfileCache = null;
let sectionSamplerCache = new Map();
let resizeObserver;

const $ = (id) => document.getElementById(id);

const dom = {
  modeDescription: $("modeDescription"),
  geometryTitle: $("geometryTitle"),
  materialSelect: $("materialSelect"),
  stripWidth: $("stripWidth"),
  thicknessRange: $("thicknessRange"),
  thicknessValue: $("thicknessValue"),
  stationRange: $("stationRange"),
  stationCountValue: $("stationCountValue"),
  stationPitch: $("stationPitch"),
  profileType: $("profileType"),
  profileWidth: $("profileWidth"),
  webWidth: $("webWidth"),
  wallHeight: $("wallHeight"),
  lipWidth: $("lipWidth"),
  bendAngle: $("bendAngle"),
  bendRadius: $("bendRadius"),
  rollDiameter: $("rollDiameter"),
  rollGap: $("rollGap"),
  webWidthValue: $("webWidthValue"),
  wallHeightValue: $("wallHeightValue"),
  lipWidthValue: $("lipWidthValue"),
  bendAngleValue: $("bendAngleValue"),
  rollGapValue: $("rollGapValue"),
  developedWidthValue: $("developedWidthValue"),
  rollContourEditor: $("rollContourEditor"),
  summaryMaterial: $("summaryMaterial"),
  summaryWidth: $("summaryWidth"),
  summaryThickness: $("summaryThickness"),
  summaryStations: $("summaryStations"),
  stageRange: $("stageRange"),
  timelineTicks: $("timelineTicks"),
  timelineStageText: $("timelineStageText"),
  timelineProgressText: $("timelineProgressText"),
  playButton: $("playButton"),
  playLabel: $("playLabel"),
  speedButton: $("speedButton"),
  speedValue: $("speedValue"),
  sceneStageLabel: $("sceneStageLabel"),
  sceneStageRole: $("sceneStageRole"),
  inspectorStageTitle: $("inspectorStageTitle"),
  stageRoleDescription: $("stageRoleDescription"),
  stageChip: $("stageChip"),
  sectionPreview: $("sectionPreview"),
  rollPairPreview: $("rollPairPreview"),
  rollPairStage: $("rollPairStage"),
  rollPairDeviation: $("rollPairDeviation"),
  downloadRollDxfButton: $("downloadRollDxfButton"),
  sectionThickness: $("sectionThickness"),
  metricAngleLabel: $("metricAngleLabel"),
  metricAngle: $("metricAngle"),
  metricAngleDelta: $("metricAngleDelta"),
  metricRadius: $("metricRadius"),
  metricDeveloped: $("metricDeveloped"),
  metricHeight: $("metricHeight"),
  stationList: $("stationList"),
  stationListCount: $("stationListCount"),
  footerStage: $("footerStage"),
  sourceStatus: $("cadFileStatus"),
  cadInput: $("cadInput"),
  uploadButton: $("uploadButton"),
  cadSceneTag: $("cadSceneTag"),
  cadSceneLabel: $("cadSceneLabel"),
  cadDetailsCard: $("cadDetailsCard"),
  sceneLoading: $("sceneLoading"),
  sceneError: $("sceneError"),
  sceneWrap: $("sceneWrap"),
  toast: $("toast"),
};

const materialLabels = {
  galvanized: "Оцинкованная сталь",
  steel: "Низкоуглеродистая сталь",
  stainless: "Нержавеющая сталь",
  aluminum: "Алюминий",
  custom: "Материал не задан",
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function fmt(value, digits = 1) {
  return Number(value).toFixed(digits).replace(".", ",");
}

function padded(value) {
  return String(value).padStart(2, "0");
}

function rollContourRadiusAt(axisPosition) {
  const points = state.rollContour;
  const x = clamp(axisPosition, -1, 1);
  for (let index = 1; index < points.length; index += 1) {
    if (x <= points[index].x) {
      const left = points[index - 1];
      const right = points[index];
      const span = right.x - left.x || 1;
      return THREE.MathUtils.lerp(left.r, right.r, (x - left.x) / span);
    }
  }
  return points[points.length - 1]?.r ?? 0.8;
}

function rollFaceHalfWidth() {
  const blankHalfWidth = Math.max(state.stripWidth, state.profileWidth) * WORLD_SCALE / 2;
  // Keep a visible working-face overhang beyond the widest incoming or formed edge.
  return Math.max(0.69, blankHalfWidth + 0.14);
}

function effectiveBendAngle() {
  if (state.mode !== "rolls") return state.bendAngle;
  const halfWidth = rollFaceHalfWidth();
  const wallPosition = (state.webWidth / 2 + state.wallHeight * 0.58) * WORLD_SCALE / halfWidth;
  const grooveRadius = (rollContourRadiusAt(wallPosition) + rollContourRadiusAt(-wallPosition)) / 2;
  const contourFactor = clamp(1 + (1 - grooveRadius) * 0.55, 0.68, 1.25);
  return clamp(state.bendAngle * contourFactor, 15, 90);
}

function ease(value) {
  const x = clamp(value, 0, 1);
  return x * x * (3 - 2 * x);
}

function currentProgress(stage = state.selectedStage) {
  if (stage <= 0) return 0;
  return clamp(stage / Math.max(1, state.stations), 0, 1);
}

function formingPlan() {
  const total = Math.max(1, Math.round(state.stations));
  if (total === 1) return { total, edgeStations: 0, profileStations: 1, finishStations: 0 };

  const hasFinishingFeature = ["p", "m", "r"].includes(state.profileType);
  const finishStations = total >= 4 && hasFinishingFeature ? 1 : 0;
  const maxEdgeStations = Math.max(1, total - finishStations - 1);
  const edgeStations = Math.min(maxEdgeStations, Math.max(1, Math.round(total * 0.3)));
  return {
    total,
    edgeStations,
    profileStations: total - edgeStations - finishStations,
    finishStations,
  };
}

function formingProgressAt(progress) {
  const plan = formingPlan();
  const position = clamp(progress, 0, 1) * plan.total;
  if (plan.total === 1) return { edge: 0, profile: ease(position), finish: 0, plan };

  const edge = ease(clamp(position / Math.max(1, plan.edgeStations), 0, 1));
  const profile = ease(clamp((position - plan.edgeStations) / Math.max(1, plan.profileStations), 0, 1));
  const finish = plan.finishStations
    ? ease(clamp((position - plan.edgeStations - plan.profileStations) / plan.finishStations, 0, 1))
    : 0;
  return { edge, profile, finish, plan };
}

function stationRole(stage) {
  const plan = formingPlan();
  if (stage <= 0) return { key: "feed", short: "Входная полоса", title: "Плоская заготовка", detail: "Плоская полоса до начала формования." };
  if (plan.total === 1) return { key: "profile", short: "Кромки + профиль", title: "Совмещённый проход", detail: "При одной клети модель совмещает подгиб кромок внутрь и формирование выбранного сечения." };
  if (stage <= plan.edgeStations) {
    const singleEdgePass = plan.edgeStations === 1;
    const finalEdgePass = stage === plan.edgeStations;
    return {
      key: "edge",
      short: singleEdgePass ? "Завальцовка кромок внутрь" : finalEdgePass ? "Доводка кромок внутрь" : "Подгиб кромок внутрь",
      title: singleEdgePass ? "Завальцовка кромок" : finalEdgePass ? "Завершение завальцовки" : "Начало завальцовки",
      detail: singleEdgePass
        ? "В этой клети выполняется возвратный подгиб обеих кромок внутрь; середина полосы остаётся плоской."
        : finalEdgePass
          ? "Закрывает возвратный подгиб обеих кромок; основная часть полосы пока остаётся плоской."
          : "Постепенно загибает обе кромки внутрь, к телу будущего профиля; середина полосы остаётся плоской.",
    };
  }
  if (stage <= plan.edgeStations + plan.profileStations) {
    const profilePass = stage - plan.edgeStations;
    const integratedFinish = !plan.finishStations && stage === plan.total;
    const profileDetails = {
      p: plan.finishStations
        ? "Для П-профиля поднимает боковые стенки и полки; рёбра жёсткости отложены на финишную клеть."
        : "Для П-профиля поднимает боковые стенки и полки; рёбра формируются вместе с основным сечением.",
      m: plan.finishStations
        ? "Для М-профиля формирует наклонные участки и полки; центральное ребро оставлено на финишную клеть."
        : "Для М-профиля формирует наклонные участки, полки и центральное ребро в основной фазе.",
      r: plan.finishStations
        ? "Формирует дугообразное R-сечение; центральное ребро отложено на финишную клеть."
        : "Формирует дугообразное R-сечение и центральное ребро в основной фазе.",
      c: "Постепенно меняет основное сечение C-профиля; фактическая раскладка проходов зависит от оснастки.",
      z: "Формирует основание и наклонные участки Z-профиля, сохраняя завальцованные кромки.",
    };
    const detail = profileDetails[state.profileType] || "Постепенно формирует выбранное сечение; точная последовательность зависит от профиля и оснастки.";
    return {
      key: "profile",
      short: integratedFinish ? "Профиль и калибровка" : profilePass === 1 ? "Подъём профиля" : "Формирование сечения",
      title: integratedFinish ? "Завершение и доводка" : profilePass === 1 ? "Начало формирования" : "Формирование сечения",
      detail: integratedFinish ? `${detail} Последняя клеть доводит размеры; отдельная калибровочная клеть в этой схеме не выделена.` : detail,
    };
  }
  const hasStiffener = ["p", "m", "r"].includes(state.profileType);
  return {
    key: "finish",
    short: hasStiffener ? "Ребро и калибровка" : "Калибровка профиля",
    title: hasStiffener ? "Ребро и калибровка" : "Калибровка сечения",
    detail: hasStiffener ? "Доформирует предусмотренное сечением ребро жёсткости и калибрует профиль." : "Стабилизирует углы и размеры готового сечения.",
  };
}

function roundPolyline(points, radius) {
  if (radius <= 0.05 || points.length < 3) return points;
  const result = [points[0]];
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const vertex = points[index];
    const next = points[index + 1];
    const incoming = { x: vertex.x - previous.x, y: vertex.y - previous.y };
    const outgoing = { x: next.x - vertex.x, y: next.y - vertex.y };
    const incomingLength = Math.hypot(incoming.x, incoming.y);
    const outgoingLength = Math.hypot(outgoing.x, outgoing.y);
    if (incomingLength < 0.001 || outgoingLength < 0.001) continue;
    incoming.x /= incomingLength;
    incoming.y /= incomingLength;
    outgoing.x /= outgoingLength;
    outgoing.y /= outgoingLength;
    const turn = Math.atan2(incoming.x * outgoing.y - incoming.y * outgoing.x, incoming.x * outgoing.x + incoming.y * outgoing.y);
    const tangentFactor = Math.tan(Math.abs(turn) / 2);
    if (Math.abs(turn) < 0.06 || !Number.isFinite(tangentFactor) || tangentFactor < 0.001) {
      result.push(vertex);
      continue;
    }
    const tangentDistance = Math.min(radius * tangentFactor, incomingLength * 0.42, outgoingLength * 0.42);
    const actualRadius = tangentDistance / tangentFactor;
    const start = { x: vertex.x - incoming.x * tangentDistance, y: vertex.y - incoming.y * tangentDistance };
    const normal = { x: -incoming.y * Math.sign(turn), y: incoming.x * Math.sign(turn) };
    const center = { x: start.x + normal.x * actualRadius, y: start.y + normal.y * actualRadius };
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const steps = clamp(Math.ceil(Math.abs(turn) / (Math.PI / 20)), 2, 9);
    for (let step = 0; step <= steps; step += 1) {
      const angle = startAngle + turn * step / steps;
      result.push({ x: center.x + actualRadius * Math.cos(angle), y: center.y + actualRadius * Math.sin(angle) });
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

function rolledEdgeRadius() {
  // Keep the returned hem legible at the preview scale while following the bend radius.
  return clamp(Math.max(state.thickness * 1.6, state.bendRadius * 1.1), 1, 3.2);
}

function buildRightProfileHalf(includeStiffeners = true) {
  const halfWidth = Math.max(20, state.profileWidth / 2);
  const edgeX = halfWidth - rolledEdgeRadius();
  const height = Math.max(3, state.wallHeight);
  const angle = THREE.MathUtils.degToRad(clamp(effectiveBendAngle(), 25, 82));
  const slopeRun = height / Math.tan(angle);

  if (state.profileType === "p") {
    const topHalf = Math.min(state.webWidth / 2, halfWidth * 0.7);
    const footX = Math.min(edgeX - 2, topHalf + slopeRun);
    const points = [{ x: 0, y: height }];
    if (includeStiffeners) {
      for (let ribX = 5; ribX < topHalf - 2; ribX += 12) {
        if (ribX - 1 > points[points.length - 1].x) points.push({ x: ribX - 1, y: height });
        points.push({ x: ribX, y: height - Math.min(0.8, height * 0.07) });
        points.push({ x: ribX + 1, y: height });
      }
    }
    if (topHalf > points[points.length - 1].x + 0.5) points.push({ x: topHalf, y: height });
    points.push({ x: footX, y: 0 }, { x: edgeX, y: 0 });
    return points;
  }

  if (state.profileType === "m") {
    const centerHalf = Math.min(state.webWidth / 2, halfWidth * 0.16);
    const riseStart = centerHalf + 6;
    const shelfStart = Math.min(edgeX - slopeRun - 4, riseStart + slopeRun);
    const outerBase = Math.max(shelfStart + 2, edgeX - 2);
    const shelfEnd = Math.max(shelfStart + 4, outerBase - Math.min(slopeRun, 12));
    const safeShelfEnd = Math.min(shelfEnd, outerBase - 0.5);
    const points = [{ x: 0, y: 0 }, { x: centerHalf, y: 0 }];
    if (includeStiffeners) points.push({ x: centerHalf + 1.4, y: 1.1 }, { x: centerHalf + 2.8, y: 0 });
    points.push(
      { x: riseStart, y: 0 },
      { x: shelfStart, y: height },
      { x: safeShelfEnd, y: height },
      { x: outerBase, y: 0 },
      { x: edgeX, y: 0 },
    );
    return points;
  }

  if (state.profileType === "r") {
    const archHalf = Math.min(state.webWidth / 2, halfWidth - 8);
    const points = includeStiffeners
      ? [{ x: 0, y: height - 0.45 }, { x: 1.2, y: height }, { x: 2.4, y: height - 0.45 }, { x: 3.6, y: height }]
      : [{ x: 0, y: height }];
    const startX = points[points.length - 1].x;
    const samples = 20;
    for (let index = 1; index <= samples; index += 1) {
      const x = startX + (archHalf - startX) * index / samples;
      const y = height * Math.max(0, 1 - (x / archHalf) ** 2);
      points.push({ x, y });
    }
    points.push({ x: edgeX, y: 0 });
    return points;
  }

  if (state.profileType === "z") {
    const baseHalf = Math.min(state.webWidth / 2, edgeX - state.wallHeight * Math.cos(angle) - 2);
    const wallEnd = { x: baseHalf + state.wallHeight * Math.cos(angle), y: state.wallHeight * Math.sin(angle) };
    return [{ x: 0, y: 0 }, { x: baseHalf, y: 0 }, wallEnd, { x: edgeX, y: wallEnd.y }];
  }

  const baseHalf = Math.min(state.webWidth / 2, edgeX - state.wallHeight * Math.cos(angle) - 2);
  const wallEnd = { x: baseHalf + state.wallHeight * Math.cos(angle), y: state.wallHeight * Math.sin(angle) };
  return [{ x: 0, y: 0 }, { x: baseHalf, y: 0 }, wallEnd, { x: edgeX, y: wallEnd.y }];
}

function rolledEdgeExtension(edge, tangent) {
  // Roll the hem around the opposite side of the incoming sheet face; keep its return leg aimed toward the web.
  const normal = { x: tangent.y, y: -tangent.x };
  const radius = rolledEdgeRadius();
  const center = { x: edge.x + normal.x * radius, y: edge.y + normal.y * radius };
  const startAngle = Math.atan2(-normal.y, -normal.x);
  const steps = 12;
  const extension = [];
  for (let step = 1; step <= steps; step += 1) {
    const angle = startAngle - Math.PI * step / steps;
    extension.push({ x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) });
  }
  const hemLength = Math.max(3, state.lipWidth);
  const end = extension[extension.length - 1];
  extension.push({ x: end.x - tangent.x * hemLength, y: end.y - tangent.y * hemLength });
  return extension;
}

function appendRolledEdge(points) {
  if (points.length < 2) return points;
  const edge = points[points.length - 1];
  const previous = points[points.length - 2];
  const dx = edge.x - previous.x;
  const dy = edge.y - previous.y;
  const tangentLength = Math.hypot(dx, dy) || 1;
  const tangent = { x: dx / tangentLength, y: dy / tangentLength };
  return [...points, ...rolledEdgeExtension(edge, tangent)];
}

function targetProfilePoints(includeStiffeners = true) {
  const cached = includeStiffeners ? targetProfileCache : baseTargetProfileCache;
  if (cached) return cached;
  const roundedHalf = roundPolyline(buildRightProfileHalf(includeStiffeners), state.bendRadius);
  const right = appendRolledEdge(roundedHalf);
  const left = right.map((point) => ({
    x: -point.x,
    y: state.profileType === "z" ? -point.y : point.y,
  })).reverse();
  const points = [...left, ...right.slice(1)];
  if (includeStiffeners) targetProfileCache = points;
  else baseTargetProfileCache = points;
  return points;
}

function developedWidth() {
  const points = targetProfilePoints();
  const lengths = crossSectionLengths(points);
  return lengths[lengths.length - 1] || state.stripWidth;
}

function hemOnlyProfilePoints() {
  const rightHem = [{ x: 0, y: 0 }, ...rolledEdgeExtension({ x: 0, y: 0 }, { x: 1, y: 0 })];
  const hemLength = crossSectionLengths(rightHem).at(-1) || 1;
  const bodyHalfWidth = Math.max(0, state.stripWidth / 2 - hemLength);
  const leftHem = rightHem.map((point) => ({
    x: -point.x - bodyHalfWidth,
    y: state.profileType === "z" ? -point.y : point.y,
  })).reverse();
  const rightPath = rightHem.slice(1).map((point) => ({ x: point.x + bodyHalfWidth, y: point.y }));
  return [...leftHem, { x: bodyHalfWidth, y: 0 }, ...rightPath];
}

function crossSection(progress = currentProgress()) {
  const t = clamp(progress, 0, 1);
  const phases = formingProgressAt(t);
  const flatHemPoints = hemOnlyProfilePoints();
  const flatHemLengths = crossSectionLengths(flatHemPoints);
  const finalPoints = targetProfilePoints(true);
  const finalLengths = crossSectionLengths(finalPoints);
  const profilePoints = phases.plan.finishStations ? targetProfilePoints(false) : finalPoints;
  const profileLengths = profilePoints === finalPoints ? finalLengths : crossSectionLengths(profilePoints);
  const sampleCount = 128;
  const section = [];

  for (let index = 0; index <= sampleCount; index += 1) {
    const materialT = index / sampleCount;
    const flat = { x: (materialT - 0.5) * state.stripWidth, y: 0 };
    const edgeForm = samplePolyline(flatHemPoints, flatHemLengths, materialT);
    const bodyForm = samplePolyline(profilePoints, profileLengths, materialT);
    const finalForm = samplePolyline(finalPoints, finalLengths, materialT);
    let formed = {
      x: THREE.MathUtils.lerp(flat.x, edgeForm.x, phases.edge),
      y: THREE.MathUtils.lerp(flat.y, edgeForm.y, phases.edge),
    };
    formed = {
      x: THREE.MathUtils.lerp(formed.x, bodyForm.x, phases.profile),
      y: THREE.MathUtils.lerp(formed.y, bodyForm.y, phases.profile),
    };
    formed = {
      x: THREE.MathUtils.lerp(formed.x, finalForm.x, phases.finish),
      y: THREE.MathUtils.lerp(formed.y, finalForm.y, phases.finish),
    };
    section.push(formed);
  }
  return section;
}

function crossSectionLengths(points) {
  const cumulative = [0];
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    cumulative.push(cumulative[i - 1] + Math.hypot(dx, dy));
  }
  return cumulative;
}

function samplePolyline(points, lengths, materialT) {
  const total = lengths[lengths.length - 1] || 1;
  const target = clamp(materialT, 0, 1) * total;
  for (let index = 1; index < lengths.length; index += 1) {
    if (target <= lengths[index]) {
      const span = lengths[index] - lengths[index - 1] || 1;
      const local = (target - lengths[index - 1]) / span;
      return {
        x: THREE.MathUtils.lerp(points[index - 1].x, points[index].x, local),
        y: THREE.MathUtils.lerp(points[index - 1].y, points[index].y, local),
      };
    }
  }
  return points[points.length - 1];
}

function sampleSection(progress, materialT) {
  const cacheKey = round(progress, 4);
  let sampler = sectionSamplerCache.get(cacheKey);
  if (!sampler) {
    const points = crossSection(progress);
    sampler = { points, lengths: crossSectionLengths(points) };
    sampler.total = sampler.lengths[sampler.lengths.length - 1] || 1;
    sectionSamplerCache.set(cacheKey, sampler);
  }
  const target = clamp(materialT, 0, 1) * sampler.total;
  for (let index = 1; index < sampler.lengths.length; index += 1) {
    if (target <= sampler.lengths[index]) {
      const span = sampler.lengths[index] - sampler.lengths[index - 1] || 1;
      const local = (target - sampler.lengths[index - 1]) / span;
      const previous = sampler.points[index - 1];
      const next = sampler.points[index];
      const dx = next.x - previous.x;
      const dy = next.y - previous.y;
      const length = Math.hypot(dx, dy) || 1;
      return {
        x: THREE.MathUtils.lerp(previous.x, next.x, local),
        y: THREE.MathUtils.lerp(previous.y, next.y, local),
        nx: -dy / length,
        ny: dx / length,
      };
    }
  }
  return sampler.points[sampler.points.length - 1];
}

function sectionHeightEnvelopeAtX(section, targetX) {
  const minX = Math.min(...section.map((point) => point.x));
  const maxX = Math.max(...section.map((point) => point.x));
  if (targetX < minX || targetX > maxX) return { minY: 0, maxY: 0 };

  const tolerance = Math.max(0.001, ((maxX - minX) / Math.max(1, section.length - 1)) * 0.7);
  let minY = Infinity;
  let maxY = -Infinity;
  const includeY = (y) => {
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };

  for (let index = 1; index < section.length; index += 1) {
    const a = section[index - 1];
    const b = section[index];
    const dx = b.x - a.x;
    if (Math.abs(dx) < 1e-6) {
      if (Math.abs(targetX - a.x) <= tolerance) {
        includeY(a.y);
        includeY(b.y);
      }
      continue;
    }
    const local = (targetX - a.x) / dx;
    if (local >= -1e-6 && local <= 1 + 1e-6) includeY(THREE.MathUtils.lerp(a.y, b.y, clamp(local, 0, 1)));
  }

  if (!Number.isFinite(minY)) {
    let nearest = section[0];
    for (const point of section) if (Math.abs(point.x - targetX) < Math.abs(nearest.x - targetX)) nearest = point;
    if (Math.abs(nearest.x - targetX) <= tolerance) includeY(nearest.y);
  }
  return Number.isFinite(minY) ? { minY, maxY } : { minY: 0, maxY: 0 };
}

function stationRollContour(stageProgress, upper, rollRadius, halfWidth, sampleCount = 96) {
  const section = crossSection(stageProgress);
  const minimumRadius = Math.max(0.02, rollRadius * 0.2);
  const maximumRadius = rollRadius * 1.65;
  const maximumOffset = rollRadius * 0.72;
  const contour = [];

  for (let index = 0; index <= sampleCount; index += 1) {
    const axial = -halfWidth + (2 * halfWidth * index) / sampleCount;
    const handContour = rollContourRadiusAt(axial / halfWidth);
    const manualCorrection = clamp((handContour - 1) * rollRadius * 0.65, -rollRadius * 0.25, rollRadius * 0.18);
    const envelope = sectionHeightEnvelopeAtX(section, axial / WORLD_SCALE);
    const upperOffset = clamp(envelope.maxY * WORLD_SCALE, -maximumOffset, maximumOffset);
    const lowerOffset = clamp(envelope.minY * WORLD_SCALE, -maximumOffset, maximumOffset);
    const radius = upper
      ? rollRadius - upperOffset + manualCorrection
      : rollRadius + lowerOffset - manualCorrection;
    contour.push({ axial, radius: clamp(radius, minimumRadius, maximumRadius) });
  }
  return contour;
}

function sceneLineLength() {
  return Math.max(2.5, (state.stations - 1) * stationSpacing() + 1.6);
}

function stationSpacing() {
  return state.stationPitch * 0.0025;
}

function stationZ(index, count = state.stations) {
  return ((count - 1) / 2 - index) * stationSpacing();
}

function stripProgressAt(linePosition, lineLength) {
  const t = clamp(linePosition, 0, 1);
  const count = state.stations;
  const firstStation = clamp((lineLength / 2 - stationZ(0, count)) / lineLength, 0, 1);
  if (count <= 1) return ease(t / Math.max(firstStation, 0.001));

  const lastStation = clamp((lineLength / 2 - stationZ(count - 1, count)) / lineLength, 0, 1);
  if (t <= firstStation) return ease(t / Math.max(firstStation, 0.001)) / count;
  if (t >= lastStation) return 1;
  const betweenStations = (t - firstStation) / Math.max(lastStation - firstStation, 0.001);
  return (1 + betweenStations * (count - 1)) / count;
}

function updateRangeFill(input) {
  if (!input) return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value || 0);
  const percentage = max === min ? 0 : ((value - min) / (max - min)) * 100;
  input.style.setProperty("--range-fill", `${percentage}%`);
}

function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => dom.toast.classList.remove("is-visible"), 2800);
}

function setStage(stage, { updateScene = true } = {}) {
  state.selectedStage = clamp(Number(stage), 0, state.stations);
  if (dom.stageRange) dom.stageRange.value = state.selectedStage;
  updateStageUI();
  if (updateScene) updateSelectedSceneStage();
}

function updateAllUI() {
  targetProfileCache = null;
  baseTargetProfileCache = null;
  sectionSamplerCache.clear();
  dom.materialSelect.value = state.material;
  if (document.activeElement !== dom.stripWidth) dom.stripWidth.value = state.stripWidth;
  dom.thicknessRange.value = state.thickness;
  dom.thicknessValue.textContent = fmt(state.thickness, 2);
  dom.stationRange.value = state.stations;
  dom.stationCountValue.textContent = padded(state.stations);
  if (document.activeElement !== dom.stationPitch) dom.stationPitch.value = state.stationPitch;
  dom.profileType.value = state.profileType;
  if (document.activeElement !== dom.profileWidth) dom.profileWidth.value = state.profileWidth;
  dom.webWidth.value = state.webWidth;
  dom.wallHeight.value = state.wallHeight;
  dom.lipWidth.value = state.lipWidth;
  dom.bendAngle.value = state.bendAngle;
  if (document.activeElement !== dom.bendRadius) dom.bendRadius.value = state.bendRadius;
  if (document.activeElement !== dom.rollDiameter) dom.rollDiameter.value = state.rollDiameter;
  dom.rollGap.value = state.rollGap;
  dom.webWidthValue.textContent = state.webWidth;
  dom.wallHeightValue.textContent = state.wallHeight;
  dom.lipWidthValue.textContent = state.lipWidth;
  dom.bendAngleValue.textContent = state.bendAngle;
  dom.rollGapValue.textContent = fmt(state.rollGap, 2);
  dom.developedWidthValue.textContent = round(developedWidth(), 0);
  drawContourEditor();
  dom.summaryMaterial.textContent = materialLabels[state.material] || materialLabels.custom;
  dom.summaryWidth.textContent = state.stripWidth;
  dom.summaryThickness.textContent = fmt(state.thickness, 2);
  dom.summaryStations.textContent = state.stations;
  dom.sectionThickness.textContent = fmt(state.thickness, 2);

  const profileDimensionLabels = {
    p: ["Ширина верхней полки", "Высота боковой стенки"],
    m: ["Ширина центральной канавки", "Высота плеча"],
    r: ["Ширина арочной части", "Высота купола"],
    c: ["Ширина основания", "Высота борта"],
    z: ["Ширина полки", "Высота борта"],
  }[state.profileType];
  dom.geometryTitle.textContent = state.mode === "rolls" ? "Параметры рабочего контура" : `${PROFILE_NAMES[state.profileType]} · целевой профиль`;
  $("webWidthLabel").textContent = state.mode === "rolls" ? "Рабочая ширина ручья" : profileDimensionLabels[0];
  $("wallHeightLabel").textContent = state.mode === "rolls" ? "Высота зоны формования" : profileDimensionLabels[1];
  $("lipWidthLabel").textContent = "Длина завальцовки";
  $("bendAngleLabel").textContent = state.mode === "rolls" ? "Угол рабочего контура" : "Угол боковой стенки";
  dom.modeDescription.textContent = state.mode === "rolls"
    ? "Контур каждой пары формируется по проходу: сначала кромки завальцовываются внутрь, затем поднимается основное сечение."
    : `Для ${PROFILE_NAMES[state.profileType]} сначала задаётся завальцовка кромок внутрь, затем профиль формируется по клетям и калибруется на выходе.`;
  $("viewSubtitle").textContent = state.mode === "rolls"
    ? "Подгиб кромок внутрь → постепенное формирование выбранного сечения"
    : "Сначала завальцовка кромок · затем формирование профиля";

  document.querySelectorAll(".mode-tab").forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".source-tab").forEach((button) => {
    const active = button.dataset.source === state.source;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  $("parametricPanel").classList.toggle("is-hidden", state.source !== "parametric");
  $("cadPanel").classList.toggle("is-hidden", state.source !== "cad");

  const developedWarning = Math.abs(developedWidth() - state.stripWidth) > 2;
  const developedCard = document.querySelector(".developed-width");
  developedCard.classList.toggle("is-warning", developedWarning);
  if (developedWarning) {
    developedCard.title = `Развёртка профиля отличается от ширины полосы на ${round(Math.abs(developedWidth() - state.stripWidth), 1)} мм. Проверьте размеры.`;
  } else {
    developedCard.title = "Упрощённая геометрическая оценка без учёта припусков на гибку.";
  }

  [dom.thicknessRange, dom.stationRange, dom.webWidth, dom.wallHeight, dom.lipWidth, dom.bendAngle, dom.rollGap, dom.stageRange].forEach(updateRangeFill);
  renderStationList();
  updateStageUI();
  drawSectionPreview();
}

function contourEditorPoint(point) {
  return {
    x: 10 + ((point.x + 1) / 2) * 220,
    y: 71 - ((point.r - 0.25) / 0.95) * 55,
  };
}

function drawContourEditor() {
  if (!dom.rollContourEditor) return;
  const points = state.rollContour.map(contourEditorPoint);
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
  const area = `${path} L${points[points.length - 1].x.toFixed(2)} 72 L${points[0].x.toFixed(2)} 72 Z`;
  const horizontalGrid = [20, 37, 54, 71].map((y) => `<line class="contour-grid" x1="10" y1="${y}" x2="230" y2="${y}" />`).join("");
  const verticalGrid = [65, 120, 175].map((x) => `<line class="contour-grid" x1="${x}" y1="11" x2="${x}" y2="72" />`).join("");
  const nodes = points.map((point, index) => `<circle class="contour-node ${activeContourDrag === index ? "is-dragging" : ""}" data-contour-index="${index}" cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="3.1" />`).join("");
  dom.rollContourEditor.innerHTML = `${horizontalGrid}${verticalGrid}<line class="contour-base" x1="10" y1="72" x2="230" y2="72" /><path class="contour-area" d="${area}" /><path class="contour-line" d="${path}" />${nodes}`;
}

function stationAngleLabel(stage) {
  if (stage <= 0) return "0°";
  const role = stationRole(stage);
  const phases = formingProgressAt(currentProgress(stage));
  if (role.key === "edge") return `${Math.round(180 * phases.edge)}°`;
  return `${Math.round(effectiveBendAngle() * phases.profile)}°`;
}

function renderStationList() {
  const count = state.stations;
  dom.stationRange.value = count;
  dom.stationRange.max = 15;
  dom.stationCountValue.textContent = padded(count);
  dom.stationListCount.textContent = `${count} ${count === 1 ? "клеть" : count < 5 ? "клети" : "клетей"}`;
  dom.stageRange.max = count;
  dom.stageRange.value = clamp(state.selectedStage, 0, count);
  dom.timelineTicks.innerHTML = Array.from({ length: count + 1 }, (_, index) => {
    const active = index <= state.selectedStage ? "is-active" : "";
    return `<span class="${active}"></span>`;
  }).join("");

  const feedRole = stationRole(0);
  const rows = [
    `<button class="station-row ${state.selectedStage === 0 ? "is-selected" : ""}" data-stage="0" title="${feedRole.detail}"><span class="row-number">IN</span><span class="row-name">${feedRole.short}</span><span class="row-angle">0°</span></button>`,
  ];
  for (let i = 1; i <= count; i += 1) {
    const role = stationRole(i);
    rows.push(`<button class="station-row ${state.selectedStage === i ? "is-selected" : ""}" data-stage="${i}" title="${role.detail}"><span class="row-number">${padded(i)}</span><span class="row-name">${role.short}</span><span class="row-angle">${stationAngleLabel(i)}</span></button>`);
  }
  dom.stationList.innerHTML = rows.join("");
  dom.stationList.querySelectorAll(".station-row").forEach((row) => {
    row.addEventListener("click", () => setStage(Number(row.dataset.stage)));
  });
  updateRangeFill(dom.stageRange);
}

function updateStageUI() {
  const stage = state.selectedStage;
  const count = state.stations;
  const progress = currentProgress(stage);
  const phases = formingProgressAt(progress);
  const role = stationRole(stage);
  const previousPhases = formingProgressAt(currentProgress(Math.max(0, stage - 1)));
  const profileAngle = effectiveBendAngle();
  const angle = role.key === "edge" ? 180 * phases.edge : profileAngle * phases.profile;
  const delta = role.key === "edge"
    ? 180 * Math.max(0, phases.edge - previousPhases.edge)
    : profileAngle * Math.max(0, phases.profile - previousPhases.profile);
  const profile = crossSection(progress);
  const minY = Math.min(...profile.map((point) => point.y));
  const maxY = Math.max(...profile.map((point) => point.y));
  const height = Math.max(0, maxY - minY);
  const title = stage === 0 ? "Входная полоса" : `Клеть ${padded(stage)} · ${role.title}`;
  const integratedFinish = count > 1 && stage === count && !phases.plan.finishStations;
  const timelineRole = role.key === "edge" ? "КРОМКИ" : role.key === "finish" || integratedFinish ? "ФИНИШ" : role.key === "profile" ? "ПРОФИЛЬ" : "ВХОД";
  const stageText = stage === 0 ? "ВХОДНАЯ ПОЛОСА" : `КЛЕТЬ ${padded(stage)} · ${timelineRole}`;

  dom.timelineStageText.textContent = stageText;
  dom.timelineProgressText.textContent = `${stage} / ${count} клетей`;
  dom.sceneStageLabel.textContent = stage === 0 ? "ВХОДНАЯ ПОЛОСА" : `КЛЕТЬ ${padded(stage)} / ${padded(count)}`;
  dom.sceneStageRole.textContent = stage === 0 ? "ПЛОСКАЯ ПОЛОСА ДО ФОРМУЮЩИХ КЛЕТЕЙ" : role.short.toUpperCase();
  dom.inspectorStageTitle.textContent = title;
  dom.inspectorStageTitle.title = role.detail;
  dom.stageRoleDescription.textContent = role.detail;
  dom.stageChip.textContent = `${padded(stage)} / ${padded(count)}`;
  dom.metricAngleLabel.textContent = role.key === "edge" ? "УГОЛ ЗАВАЛЬЦОВКИ" : "УГОЛ ПРОФИЛЯ";
  dom.metricAngle.textContent = String(Math.round(angle));
  dom.metricAngleDelta.textContent = stage === 0
    ? "плоское исходное состояние"
    : role.key === "finish"
      ? "финишное ребро и калибровка"
      : integratedFinish
        ? `+${Math.round(delta)}° · финальная доводка`
        : `+${Math.round(delta)}° за проход`;
  dom.metricRadius.textContent = fmt(state.bendRadius, 1);
  dom.metricDeveloped.textContent = String(round(developedWidth(), 0));
  dom.metricHeight.textContent = String(round(height, 1));
  dom.footerStage.textContent = padded(stage);

  const selectedRow = dom.stationList.querySelector(`[data-stage="${stage}"]`);
  if (selectedRow && !selectedRow.classList.contains("is-selected")) {
    dom.stationList.querySelectorAll(".station-row").forEach((row) => row.classList.remove("is-selected"));
    selectedRow.classList.add("is-selected");
  }
  dom.timelineTicks.querySelectorAll("span").forEach((tick, index) => tick.classList.toggle("is-active", index <= stage));
  updateRangeFill(dom.stageRange);
  drawSectionPreview();
  drawRollPairPreview();
}

function drawSectionPreview() {
  if (!dom.sectionPreview) return;
  const progress = currentProgress();
  const points = crossSection(progress);
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const scale = Math.min(224 / width, 99 / height);
  const centerX = (minX + maxX) / 2;
  const baseline = 125;
  const project = (point) => ({
    x: 140 + (point.x - centerX) * scale,
    y: baseline - point.y * scale,
  });
  const screenPoints = points.map(project);
  const path = screenPoints.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ");
  const fillPath = `${path} L${screenPoints[screenPoints.length - 1].x.toFixed(2)} ${baseline} L${screenPoints[0].x.toFixed(2)} ${baseline} Z`;
  const phases = formingProgressAt(progress);
  const role = stationRole(state.selectedStage);
  const angle = Math.round(role.key === "edge" ? 180 * phases.edge : effectiveBendAngle() * phases.profile);
  const webLeft = project({ x: -state.webWidth / 2, y: 0 });
  const webRight = project({ x: state.webWidth / 2, y: 0 });
  const midWeb = (webLeft.x + webRight.x) / 2;

  dom.sectionPreview.innerHTML = `
    <defs>
      <linearGradient id="sectionFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#da8066" stop-opacity=".18"/><stop offset="1" stop-color="#da8066" stop-opacity=".025"/></linearGradient>
      <filter id="sectionGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.6" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>
    <line x1="24" y1="${baseline}" x2="257" y2="${baseline}" stroke="#e8edef" stroke-width="1" stroke-dasharray="3 4" />
    <line x1="${midWeb.toFixed(2)}" y1="18" x2="${midWeb.toFixed(2)}" y2="148" stroke="#f0f3f4" stroke-width="1" />
    <path d="${fillPath}" fill="url(#sectionFill)" stroke="none" />
    <path d="${path}" fill="none" stroke="#c96d58" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#sectionGlow)" />
    <circle cx="${screenPoints[0].x.toFixed(2)}" cy="${screenPoints[0].y.toFixed(2)}" r="2.1" fill="#d17a60" />
    <circle cx="${screenPoints[screenPoints.length - 1].x.toFixed(2)}" cy="${screenPoints[screenPoints.length - 1].y.toFixed(2)}" r="2.1" fill="#d17a60" />
    <text x="20" y="20" fill="#a3afb5" font-family="DM Mono, monospace" font-size="7">${PROFILE_NAMES[state.profileType]}</text>
    <text x="258" y="20" text-anchor="end" fill="#54858b" font-family="DM Mono, monospace" font-size="8">${angle}°</text>
  `;
}

function drawRollPairPreview() {
  if (!dom.rollPairPreview) return;
  const stage = state.selectedStage;
  const progress = currentProgress(stage);
  const rollRadius = clamp(state.rollDiameter * WORLD_SCALE / 2, 0.12, 0.85);
  const halfWidth = rollFaceHalfWidth();
  const upper = stationRollContour(progress, true, rollRadius, halfWidth);
  const lower = stationRollContour(progress, false, rollRadius, halfWidth);
  const nominalRadiusMm = rollRadius / WORLD_SCALE;
  const maxDeviationMm = Math.max(0.8, ...upper.map((point) => Math.abs(point.radius / WORLD_SCALE - nominalRadiusMm)), ...lower.map((point) => Math.abs(point.radius / WORLD_SCALE - nominalRadiusMm)));
  const verticalScale = 20 / maxDeviationMm;
  const xFor = (index, length) => 14 + (index / Math.max(1, length - 1)) * 252;
  const upperPath = upper.map((point, index) => `${index ? "L" : "M"}${xFor(index, upper.length).toFixed(2)} ${(34 - (point.radius / WORLD_SCALE - nominalRadiusMm) * verticalScale).toFixed(2)}`).join(" ");
  const lowerPath = lower.map((point, index) => `${index ? "L" : "M"}${xFor(index, lower.length).toFixed(2)} ${(86 + (point.radius / WORLD_SCALE - nominalRadiusMm) * verticalScale).toFixed(2)}`).join(" ");
  const axialHalfWidthMm = halfWidth / WORLD_SCALE;

  const role = stationRole(stage);
  dom.rollPairStage.textContent = stage === 0 ? "ВХОД · ПЛОСКАЯ ПОЛОСА" : `КЛЕТЬ ${padded(stage)} · ${role.short.toUpperCase()}`;
  dom.rollPairDeviation.textContent = `Отклонение радиуса от номинала: до ${fmt(maxDeviationMm, 1)} мм`;
  dom.rollPairPreview.innerHTML = `
    <line class="tool-preview-nominal" x1="14" y1="34" x2="266" y2="34" />
    <line class="tool-preview-nominal" x1="14" y1="86" x2="266" y2="86" />
    <line class="tool-preview-divider" x1="14" y1="60" x2="266" y2="60" />
    <path class="tool-preview-curve tool-preview-upper" d="${upperPath}" />
    <path class="tool-preview-curve tool-preview-lower" d="${lowerPath}" />
    <text class="tool-preview-label" x="16" y="12">ВЕРХНИЙ ВАЛЕЦ</text>
    <text class="tool-preview-label" x="16" y="122">НИЖНИЙ ВАЛЕЦ</text>
    <text class="tool-preview-axis" x="14" y="72">−${fmt(axialHalfWidthMm, 0)} мм</text>
    <text class="tool-preview-axis" x="140" y="72" text-anchor="middle">0</text>
    <text class="tool-preview-axis" x="266" y="72" text-anchor="end">+${fmt(axialHalfWidthMm, 0)} мм</text>
  `;
}

function createMaterial(color, options = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness: options.metalness ?? 0.35,
    roughness: options.roughness ?? 0.42,
    side: options.side ?? THREE.FrontSide,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
  });
}

function addBox(group, size, position, material, options = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
  mesh.position.set(position[0], position[1], position[2]);
  if (options.rotation) mesh.rotation.set(...options.rotation);
  if (options.castShadow !== false) mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addBeamBetween(group, start, end, radius, material) {
  const startVector = new THREE.Vector3(...start);
  const endVector = new THREE.Vector3(...end);
  const direction = new THREE.Vector3().subVectors(endVector, startVector);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, direction.length(), 8), material);
  mesh.position.copy(startVector).add(endVector).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}

function makeTextSprite(text, color = "#4c7181", background = "rgba(255,255,255,.88)") {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 56;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = background;
  context.beginPath();
  context.roundRect(18, 7, 124, 42, 11);
  context.fill();
  context.strokeStyle = "rgba(177,198,205,.75)";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = color;
  context.font = "600 21px monospace";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 80, 29);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(0.38, 0.15, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function clearObjectGroup(group) {
  if (!group) return;
  while (group.children.length) {
    const child = group.children[0];
    group.remove(child);
    child.traverse?.((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) {
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        materials.forEach((material) => {
          material.map?.dispose();
          material.dispose();
        });
      }
    });
  }
}

function makeRoll(stageProgress, upper, rollRadius, halfWidth) {
  const holder = new THREE.Group();
  const profile = stationRollContour(stageProgress, upper, rollRadius, halfWidth);
  const points = [new THREE.Vector2(0, -halfWidth), new THREE.Vector2(profile[0].radius * 0.34, -halfWidth)];
  profile.forEach(({ axial, radius }) => points.push(new THREE.Vector2(radius, axial)));
  points.push(new THREE.Vector2(profile[profile.length - 1].radius * 0.34, halfWidth), new THREE.Vector2(0, halfWidth), new THREE.Vector2(0, -halfWidth));
  const geometry = new THREE.LatheGeometry(points, 48);
  geometry.computeVertexNormals();
  const rollMaterial = createMaterial(upper ? "#b2bdc2" : "#c1cbd0", { metalness: 0.78, roughness: 0.25 });
  const body = new THREE.Mesh(geometry, rollMaterial);
  body.rotation.z = Math.PI / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  holder.add(body);

  const shaftRadius = Math.max(0.04, rollRadius * 0.16);
  const shaftLength = halfWidth * 2 + 0.48;
  const shaftGeometry = new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 24);
  shaftGeometry.rotateZ(Math.PI / 2);
  const shaft = new THREE.Mesh(shaftGeometry, createMaterial("#8b9aa1", { metalness: 0.86, roughness: 0.22 }));
  shaft.castShadow = true;
  holder.add(shaft);

  for (const side of [-1, 1]) {
    const collarGeometry = new THREE.CylinderGeometry(shaftRadius * 1.4, shaftRadius * 1.4, 0.075, 24);
    collarGeometry.rotateZ(Math.PI / 2);
    const collar = new THREE.Mesh(collarGeometry, createMaterial("#d0d8db", { metalness: 0.78, roughness: 0.24 }));
    collar.position.x = side * (halfWidth + 0.08);
    holder.add(collar);
  }
  return holder;
}

function buildStripMesh(lineLength, planeY) {
  const acrossSegments = 112;
  const lengthSegments = Math.max(52, state.stations * 16);
  const topPositions = [];
  const bottomPositions = [];
  const topUvs = [];
  const bottomUvs = [];
  const indices = [];
  const gridSize = (lengthSegments + 1) * (acrossSegments + 1);
  const halfThickness = state.thickness / 2;

  for (let row = 0; row <= lengthSegments; row += 1) {
    const t = row / lengthSegments;
    const progress = stripProgressAt(t, lineLength);
    const z = lineLength / 2 - t * lineLength;
    for (let column = 0; column <= acrossSegments; column += 1) {
      const u = column / acrossSegments;
      const sample = sampleSection(progress, u);
      const topX = sample.x + sample.nx * halfThickness;
      const topY = sample.y + sample.ny * halfThickness;
      const bottomX = sample.x - sample.nx * halfThickness;
      const bottomY = sample.y - sample.ny * halfThickness;
      topPositions.push(topX * WORLD_SCALE, planeY + topY * WORLD_SCALE, z);
      bottomPositions.push(bottomX * WORLD_SCALE, planeY + bottomY * WORLD_SCALE, z);
      topUvs.push(u, t);
      bottomUvs.push(u, t);
    }
  }

  for (let row = 0; row < lengthSegments; row += 1) {
    for (let column = 0; column < acrossSegments; column += 1) {
      const a = row * (acrossSegments + 1) + column;
      const right = a + 1;
      const nextRow = a + acrossSegments + 1;
      const nextRight = nextRow + 1;
      indices.push(a, right, nextRow, right, nextRight, nextRow);
      const bottomA = gridSize + a;
      const bottomRight = gridSize + right;
      const bottomNext = gridSize + nextRow;
      const bottomNextRight = gridSize + nextRight;
      indices.push(bottomA, bottomNext, bottomRight, bottomRight, bottomNext, bottomNextRight);
    }
  }

  for (let row = 0; row < lengthSegments; row += 1) {
    for (const column of [0, acrossSegments]) {
      const topA = row * (acrossSegments + 1) + column;
      const topB = (row + 1) * (acrossSegments + 1) + column;
      const bottomA = gridSize + topA;
      const bottomB = gridSize + topB;
      indices.push(topA, bottomA, topB, bottomA, bottomB, topB);
    }
  }
  for (const row of [0, lengthSegments]) {
    for (let column = 0; column < acrossSegments; column += 1) {
      const topA = row * (acrossSegments + 1) + column;
      const topB = topA + 1;
      const bottomA = gridSize + topA;
      const bottomB = gridSize + topB;
      indices.push(topA, topB, bottomA, topB, bottomB, bottomA);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([...topPositions, ...bottomPositions], 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute([...topUvs, ...bottomUvs], 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const sheet = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
    color: "#bd5746",
    metalness: 0.4,
    roughness: 0.35,
    clearcoat: 0.26,
    side: THREE.DoubleSide,
  }));
  sheet.castShadow = true;
  sheet.receiveShadow = true;
  stripRoot.add(sheet);

  const edgeMaterial = new THREE.LineBasicMaterial({ color: "#8d4238", transparent: true, opacity: 0.86 });
  for (const u of [0, 1]) {
    const edgePoints = [];
    for (let row = 0; row <= lengthSegments; row += 1) {
      const t = row / lengthSegments;
      const progress = stripProgressAt(t, lineLength);
      const sample = sampleSection(progress, u);
      const topX = sample.x + sample.nx * halfThickness;
      const topY = sample.y + sample.ny * halfThickness;
      edgePoints.push(new THREE.Vector3(topX * WORLD_SCALE, planeY + topY * WORLD_SCALE + 0.001, lineLength / 2 - t * lineLength));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgePoints), edgeMaterial.clone());
    stripRoot.add(line);
  }
}

function addBearing(group, x, y, z, size, darkMaterial, brightMaterial) {
  addBox(group, [0.25, 0.24, 0.27], [x, y, z], darkMaterial);
  addBox(group, [0.205, 0.17, 0.225], [x + Math.sign(x) * 0.025, y, z], brightMaterial);
  for (const yOffset of [-0.075, 0.075]) {
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.018, 12), createMaterial("#d6dee1", { metalness: 0.8, roughness: 0.22 }));
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(x + Math.sign(x) * 0.14, y + yOffset, z);
    group.add(bolt);
  }
}

function addMachineFrame() {
  const lineLength = sceneLineLength();
  const rollRadius = clamp(state.rollDiameter * WORLD_SCALE / 2, 0.12, 0.85);
  const stripPlaneY = 0.7 + rollRadius;
  const gap = state.rollGap * WORLD_SCALE;
  const lowerY = stripPlaneY - rollRadius - gap / 2;
  const upperY = stripPlaneY + rollRadius + gap / 2;
  const supportTop = upperY + rollRadius + 0.2;
  const halfWidth = rollFaceHalfWidth();
  const supportX = halfWidth + 0.14;
  const railX = supportX + 0.12;
  const frameBlue = createMaterial("#1a4e71", { metalness: 0.46, roughness: 0.42 });
  const frameLight = createMaterial("#2c7193", { metalness: 0.42, roughness: 0.38 });
  const frameDark = createMaterial("#123b5b", { metalness: 0.38, roughness: 0.48 });
  const bearingLight = createMaterial("#536a76", { metalness: 0.45, roughness: 0.4 });
  const braceMaterial = createMaterial("#235c7d", { metalness: 0.42, roughness: 0.4 });
  const steelMaterial = createMaterial("#c4cdd1", { metalness: 0.82, roughness: 0.23 });

  for (const side of [-1, 1]) {
    addBox(machineRoot, [0.16, 0.17, lineLength + 0.48], [side * railX, 0.15, 0], frameDark);
    addBox(machineRoot, [0.1, 0.1, lineLength + 0.28], [side * (railX - 0.02), 0.27, 0], frameBlue);
  }
  for (const z of [-lineLength / 2 + 0.08, lineLength / 2 - 0.08]) {
    addBox(machineRoot, [railX * 2 + 0.16, 0.16, 0.18], [0, 0.14, z], frameBlue);
  }
  for (const side of [-1, 1]) {
    for (const z of [-lineLength / 2 + 0.2, lineLength / 2 - 0.2]) {
      addBeamBetween(machineRoot, [side * railX, 0.22, z], [side * 0.61, 0.88, z], 0.045, braceMaterial);
    }
  }

  const count = state.stations;
  const stations = [];
  for (let i = 0; i < count; i += 1) {
    const z = stationZ(i, count);
    const stageProgress = (i + 1) / count;
    stations.push({ z, stage: i + 1, progress: stageProgress });

    for (const side of [-1, 1]) {
      const x = side * supportX;
      const columnHeight = supportTop - 0.28;
      addBox(machineRoot, [0.17, columnHeight, 0.2], [x, 0.22 + columnHeight / 2, z], frameBlue);
      addBox(machineRoot, [0.205, 0.065, 0.23], [x, 0.32, z], frameLight);
      addBearing(machineRoot, side * supportX, lowerY, z, 1, frameDark, bearingLight);
      addBearing(machineRoot, side * supportX, upperY, z, 1, frameDark, bearingLight);
      for (const y of [0.36, supportTop - 0.11]) {
        const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.022, 14), steelMaterial);
        bolt.rotation.z = Math.PI / 2;
        bolt.position.set(x + side * 0.09, y, z);
        machineRoot.add(bolt);
      }
    }

    const lowerRoll = makeRoll(stageProgress, false, rollRadius, halfWidth);
    lowerRoll.position.set(0, lowerY, z);
    const upperRoll = makeRoll(stageProgress, true, rollRadius, halfWidth);
    upperRoll.position.set(0, upperY, z);
    machineRoot.add(lowerRoll, upperRoll);
    animatedRolls.push(lowerRoll, upperRoll);

    const label = makeTextSprite(padded(i + 1));
    label.position.set(supportX + 0.22, supportTop + 0.18, z);
    label.visible = labelsVisible;
    machineRoot.add(label);
    stationSprites.push(label);
  }

  selectedMarker = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.013, 8, 44), new THREE.MeshBasicMaterial({ color: "#e19562", transparent: true, opacity: 0.96, depthTest: false }));
  selectedMarker.rotation.x = Math.PI / 2;
  selectedMarker.position.set(0, 0.08, 0);
  selectedMarker.visible = false;
  selectedMarker.renderOrder = 9;
  machineRoot.add(selectedMarker);

  selectedSlice = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#e58d5e", linewidth: 2, depthTest: false }));
  selectedSlice.renderOrder = 9;
  stripRoot.add(selectedSlice);
  buildStripMesh(lineLength, stripPlaneY);
  return { lineLength, supportTop, stripPlaneY, stations };
}

function disposeGroupResources(group) {
  while (group.children.length) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) {
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        materials.forEach((material) => {
          material.map?.dispose();
          material.dispose();
        });
      }
    });
  }
}

function buildSceneModel() {
  if (!scene || !machineRoot || !stripRoot) return;
  disposeGroupResources(machineRoot);
  disposeGroupResources(stripRoot);
  stationSprites = [];
  animatedRolls = [];
  selectedMarker = null;
  selectedSlice = null;

  const lineLength = sceneLineLength();
  if (scene.fog) {
    scene.fog.near = Math.max(12, lineLength * 0.45);
    scene.fog.far = Math.max(32, lineLength * 1.35);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(16, lineLength + 8), Math.max(16, lineLength + 8)), new THREE.MeshStandardMaterial({ color: "#e8eef0", roughness: 1, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.035;
  floor.receiveShadow = true;
  machineRoot.add(floor);

  const grid = new THREE.GridHelper(Math.max(12, lineLength + 5), 32, "#ccd8dc", "#e1e8ea");
  grid.position.y = 0.041;
  grid.material.transparent = true;
  grid.material.opacity = 0.48;
  machineRoot.add(grid);

  const layout = addMachineFrame();
  currentStripPlaneY = layout.stripPlaneY;
  updateSelectedSceneStage();
  dom.sceneLoading.classList.add("is-ready");
}

function updateSelectedSceneStage() {
  if (!selectedMarker || !selectedSlice || !machineRoot || !stripRoot) return;
  const count = state.stations;
  const stage = state.selectedStage;
  const selectedIndex = stage - 1;
  if (stage > 0 && selectedIndex >= 0) {
    const z = stationZ(selectedIndex, count);
    selectedMarker.position.z = z;
    selectedMarker.visible = true;
    const progress = currentProgress(stage);
    const points = crossSection(progress).map((point) => new THREE.Vector3(point.x * WORLD_SCALE, currentStripPlaneY + point.y * WORLD_SCALE + 0.004, z));
    selectedSlice.geometry.dispose();
    selectedSlice.geometry = new THREE.BufferGeometry().setFromPoints(points);
    selectedSlice.visible = true;
  } else {
    selectedMarker.visible = false;
    selectedSlice.visible = false;
  }
}

function initScene() {
  try {
    const width = dom.sceneWrap.clientWidth;
    const height = dom.sceneWrap.clientHeight;
    scene = new THREE.Scene();
    scene.background = new THREE.Color("#f0f4f5");
    scene.fog = new THREE.Fog("#f0f4f5", 12, 32);

    camera = new THREE.PerspectiveCamera(35, width / Math.max(1, height), 0.05, 80);
    camera.position.set(4.8, 4.6, 6.8);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.setAttribute("aria-label", "Интерактивная 3D-сцена линии профилирования");
    dom.sceneWrap.prepend(renderer.domElement);

    const hemisphere = new THREE.HemisphereLight("#ffffff", "#a8b8c0", 2.15);
    scene.add(hemisphere);
    const keyLight = new THREE.DirectionalLight("#ffffff", 3.2);
    keyLight.position.set(4.5, 9, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1536, 1536);
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.bias = -0.0002;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight("#bfdee5", 1.25);
    fillLight.position.set(-6, 4, -4);
    scene.add(fillLight);
    const frontLight = new THREE.PointLight("#ffffff", 0.55, 18);
    frontLight.position.set(0, 5, 8);
    scene.add(frontLight);

    machineRoot = new THREE.Group();
    stripRoot = new THREE.Group();
    cadRoot = new THREE.Group();
    scene.add(machineRoot, stripRoot, cadRoot);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.4;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, 1, 0);
    controls.update();

    buildSceneModel();
    fitCamera();
    resizeObserver = new ResizeObserver(() => resizeScene());
    resizeObserver.observe(dom.sceneWrap);
    renderer.setAnimationLoop(animate);
  } catch (error) {
    console.error("Unable to initialize 3D scene", error);
    dom.sceneError.classList.remove("is-hidden");
    dom.sceneLoading.classList.add("is-ready");
  }
}

function resizeScene() {
  if (!renderer || !camera) return;
  const width = dom.sceneWrap.clientWidth;
  const height = dom.sceneWrap.clientHeight;
  if (!width || !height) return;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function animate(time) {
  if (!renderer || !scene || !camera) return;
  const delta = lastFrame ? Math.min((time - lastFrame) / 1000, 0.05) : 0;
  lastFrame = time;
  controls?.update();
  if (isPlaying) {
    playbackAccumulator += delta * playbackSpeed;
    if (playbackAccumulator > 0.58) {
      playbackAccumulator = 0;
      const nextStage = state.selectedStage >= state.stations ? 0 : state.selectedStage + 1;
      setStage(nextStage);
    }
    const rotation = (time / 1000) * 1.3 * playbackSpeed;
    animatedRolls.forEach((roll, index) => {
      roll.rotation.x = rotation + index * 0.3;
    });
  }
  renderer.render(scene, camera);
}

function fitCamera() {
  if (!camera || !controls) return;
  const distance = Math.max(5.8, sceneLineLength() * 1.05);
  controls.maxDistance = Math.max(28, distance * 2);
  controls.target.set(0, 1.0, 0);
  camera.position.set(distance * 0.57, distance * 0.55, distance * 0.82);
  camera.updateProjectionMatrix();
  controls.update();
}

function rebuildModel(fit = false) {
  if (!scene) return;
  const oldCad = cadRoot?.children?.length ? cadRoot.children[0] : null;
  buildSceneModel();
  if (oldCad && cadRoot) cadRoot.add(oldCad);
  updateSelectedSceneStage();
  if (activeCadFile) dom.cadSceneTag.classList.remove("is-hidden");
  if (fit) fitCamera();
}

function scheduleModelRebuild(fit = false) {
  window.clearTimeout(modelRebuildTimer);
  modelRebuildTimer = window.setTimeout(() => rebuildModel(fit), 70);
}

function updateAfterGeometryChange(fit = false) {
  updateAllUI();
  rebuildModel(fit);
}

function togglePlayback() {
  isPlaying = !isPlaying;
  dom.playButton.classList.toggle("is-playing", isPlaying);
  dom.playButton.setAttribute("aria-label", isPlaying ? "Остановить эмуляцию" : "Запустить эмуляцию");
  dom.playLabel.textContent = isPlaying ? "Пауза" : "Пуск";
  dom.playButton.querySelector(".play-glyph").textContent = isPlaying ? "Ⅱ" : "▶";
  if (isPlaying && state.selectedStage >= state.stations) setStage(0);
}

function contourPointFromPointer(event) {
  const rect = dom.rollContourEditor.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const px = ((event.clientX - rect.left) / rect.width) * 240;
  const py = ((event.clientY - rect.top) / rect.height) * 84;
  return {
    x: clamp(((px - 10) / 220) * 2 - 1, -1, 1),
    r: clamp(0.25 + ((71 - py) / 55) * 0.95, 0.25, 1.2),
  };
}

function bindContourEditor() {
  const editor = dom.rollContourEditor;
  editor.addEventListener("pointerdown", (event) => {
    const node = event.target.closest?.("[data-contour-index]");
    if (!node) return;
    event.preventDefault();
    activeContourDrag = Number(node.dataset.contourIndex);
    try { editor.setPointerCapture(event.pointerId); } catch { /* Pointer capture may be unavailable in embedded viewers. */ }
    drawContourEditor();
  });
  editor.addEventListener("pointermove", (event) => {
    if (activeContourDrag < 0) return;
    const next = contourPointFromPointer(event);
    if (!next) return;
    const index = activeContourDrag;
    const point = state.rollContour[index];
    if (index > 0 && index < state.rollContour.length - 1) {
      point.x = clamp(next.x, state.rollContour[index - 1].x + 0.025, state.rollContour[index + 1].x - 0.025);
    }
    point.r = next.r;
    updateAllUI();
    scheduleModelRebuild();
  });
  const endDrag = () => {
    if (activeContourDrag < 0) return;
    activeContourDrag = -1;
    drawContourEditor();
    scheduleModelRebuild();
  };
  editor.addEventListener("pointerup", endDrag);
  editor.addEventListener("pointercancel", endDrag);
  editor.addEventListener("dblclick", (event) => {
    event.preventDefault();
    const node = event.target.closest?.("[data-contour-index]");
    if (node) {
      const index = Number(node.dataset.contourIndex);
      if (index === 0 || index === state.rollContour.length - 1) {
        showToast("Крайние точки фиксируют ширину осевого контура.");
        return;
      }
      state.rollContour.splice(index, 1);
      updateAllUI();
      scheduleModelRebuild();
      return;
    }
    const next = contourPointFromPointer(event);
    if (!next || next.x <= -0.96 || next.x >= 0.96) return;
    const closePoint = state.rollContour.some((point) => Math.abs(point.x - next.x) < 0.035);
    if (closePoint) {
      showToast("Чтобы добавить точку, выберите свободный участок контура.");
      return;
    }
    state.rollContour.push(next);
    state.rollContour.sort((a, b) => a.x - b.x);
    updateAllUI();
    scheduleModelRebuild();
  });
  $("resetContourButton").addEventListener("click", () => {
    state.rollContour = DEFAULT_ROLL_CONTOUR.map((point) => ({ ...point }));
    updateAllUI();
    scheduleModelRebuild();
    showToast("Контур вальца восстановлен.");
  });
}

function bindEvents() {
  bindContourEditor();
  document.querySelectorAll(".mode-tab").forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      updateAllUI();
      rebuildModel();
      showToast(state.mode === "rolls" ? "Режим: геометрия вальцов → профиль" : "Режим: целевой профиль → схема клетей");
    });
  });

  dom.materialSelect.addEventListener("change", () => {
    state.material = dom.materialSelect.value;
    updateAllUI();
  });
  dom.stripWidth.addEventListener("input", () => {
    state.stripWidth = clamp(Number(dom.stripWidth.value) || INITIAL_STATE.stripWidth, 40, 400);
    updateAllUI();
    scheduleModelRebuild();
  });
  dom.stripWidth.addEventListener("change", () => {
    dom.stripWidth.value = state.stripWidth;
  });
  dom.thicknessRange.addEventListener("input", () => {
    state.thickness = Number(dom.thicknessRange.value);
    updateAllUI();
    scheduleModelRebuild();
  });
  dom.stationRange.addEventListener("input", () => {
    state.stations = Number(dom.stationRange.value);
    state.selectedStage = clamp(state.selectedStage, 0, state.stations);
    updateAfterGeometryChange(true);
  });
  dom.stationPitch.addEventListener("input", () => {
    state.stationPitch = clamp(Number(dom.stationPitch.value) || 500, 100, 1200);
    updateAllUI();
    scheduleModelRebuild(true);
  });
  dom.stationPitch.addEventListener("change", () => {
    dom.stationPitch.value = state.stationPitch;
    window.clearTimeout(modelRebuildTimer);
    rebuildModel(true);
  });
  dom.profileType.addEventListener("change", () => {
    state.profileType = dom.profileType.value;
    Object.assign(state, PROFILE_PRESETS[state.profileType]);
    updateAfterGeometryChange();
  });

  const rangeBindings = [
    [dom.webWidth, "webWidth"],
    [dom.wallHeight, "wallHeight"],
    [dom.lipWidth, "lipWidth"],
    [dom.bendAngle, "bendAngle"],
    [dom.rollGap, "rollGap"],
  ];
  rangeBindings.forEach(([input, property]) => {
    input.addEventListener("input", () => {
      state[property] = Number(input.value);
      updateAllUI();
      scheduleModelRebuild();
    });
  });
  const numberBindings = [
    [dom.profileWidth, "profileWidth", 40, 200],
    [dom.bendRadius, "bendRadius", 0.5, 6],
    [dom.rollDiameter, "rollDiameter", 30, 180],
  ];
  numberBindings.forEach(([input, property, min, max]) => {
    input.addEventListener("input", () => {
      state[property] = clamp(Number(input.value) || min, min, max);
      updateAllUI();
      scheduleModelRebuild();
    });
    input.addEventListener("change", () => {
      input.value = state[property];
    });
  });

  dom.stageRange.addEventListener("input", () => setStage(dom.stageRange.value));
  dom.playButton.addEventListener("click", togglePlayback);
  dom.speedButton.addEventListener("click", () => {
    playbackSpeed = playbackSpeed >= 2 ? 0.75 : round(playbackSpeed + 0.5, 1);
    dom.speedValue.textContent = fmt(playbackSpeed, 1);
    showToast(`Скорость эмуляции: ×${fmt(playbackSpeed, 1)}`);
  });
  $("fitButton").addEventListener("click", fitCamera);
  $("orbitButton").addEventListener("click", (event) => {
    controls.enabled = !controls.enabled;
    event.currentTarget.classList.toggle("active", controls.enabled);
    showToast(controls.enabled ? "Вращение камеры включено" : "Камера зафиксирована");
  });
  $("toggleLabelsButton").addEventListener("click", (event) => {
    labelsVisible = !labelsVisible;
    stationSprites.forEach((sprite) => { sprite.visible = labelsVisible; });
    event.currentTarget.classList.toggle("active", labelsVisible);
  });
  $("stationListToggle").addEventListener("click", (event) => {
    const collapsed = dom.stationList.classList.toggle("is-hidden");
    event.currentTarget.textContent = collapsed ? "+" : "−";
    event.currentTarget.setAttribute("aria-label", collapsed ? "Развернуть карту клетей" : "Свернуть карту клетей");
  });

  document.querySelectorAll(".source-tab").forEach((button) => {
    button.addEventListener("click", () => {
      state.source = button.dataset.source;
      updateAllUI();
      if (state.source === "cad" && !activeCadFile) showToast("Загрузите модель STEP или IGES для осмотра в 3D.");
    });
  });
  dom.uploadButton.addEventListener("click", () => dom.cadInput.click());
  dom.cadInput.addEventListener("change", async () => {
    const file = dom.cadInput.files?.[0];
    if (file) await importCadFile(file);
    dom.cadInput.value = "";
  });
  $("removeCadButton").addEventListener("click", removeCadModel);
  $("cadDetailsRemove").addEventListener("click", removeCadModel);

  $("exportButton").addEventListener("click", exportProject);
  $("downloadSvgButton").addEventListener("click", downloadSectionSvg);
  dom.downloadRollDxfButton.addEventListener("click", downloadRollProfilesDxf);
  $("resetButton").addEventListener("click", resetProject);
  $("disclaimerMore").addEventListener("click", () => $("infoDialog").showModal());
  $("infoDialog").querySelector("form").addEventListener("submit", () => $("infoDialog").close());
}

function initOcct() {
  if (!occtPromise) {
    occtPromise = import("occt-import-js").then((module) => {
      const factory = module.default || module;
      return factory({
        locateFile: (path) => path.endsWith(".wasm") ? occtWasmUrl : path,
        print: () => {},
        printErr: (message) => console.warn("CAD importer:", message),
      });
    });
  }
  return occtPromise;
}

function addCadMeshes(result) {
  const cadContent = new THREE.Group();
  let meshCount = 0;
  for (const meshData of result.meshes || []) {
    const position = meshData.attributes?.position?.array;
    if (!position?.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    if (meshData.attributes?.normal?.array?.length) {
      geometry.setAttribute("normal", new THREE.Float32BufferAttribute(meshData.attributes.normal.array, 3));
    } else {
      geometry.computeVertexNormals();
    }
    if (meshData.index?.array?.length) geometry.setIndex(meshData.index.array);
    geometry.computeBoundingSphere();
    const color = meshData.color?.length >= 3
      ? new THREE.Color(meshData.color[0], meshData.color[1], meshData.color[2])
      : new THREE.Color("#c99468");
    const material = new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.35, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    cadContent.add(mesh);
    meshCount += 1;
  }
  if (!meshCount) throw new Error("В CAD-файле не найдена отображаемая геометрия.");

  cadContent.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(cadContent);
  const dimensions = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  cadContent.position.copy(center).multiplyScalar(-1);
  const maxDimension = Math.max(dimensions.x, dimensions.y, dimensions.z, 1);
  const fitScale = Math.min(WORLD_SCALE, 1.55 / maxDimension);

  const modelRoot = new THREE.Group();
  modelRoot.add(cadContent);
  modelRoot.scale.setScalar(fitScale);
  modelRoot.position.set(1.65, 0.82, 0);
  cadRoot.add(modelRoot);
  return { meshCount, dimensions, fitScale };
}

async function importCadFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!new Set(["step", "stp", "iges", "igs"]).has(extension)) {
    showCadStatus("Поддерживаются STEP/STP и IGES/IGS.", "error");
    return;
  }
  if (file.size > 150 * 1024 * 1024) {
    showCadStatus("Файл больше ограничения 150 МБ.", "error");
    return;
  }
  showCadStatus(`Импортируем ${file.name}…`, "loading");
  try {
    const importer = await initOcct();
    const content = new Uint8Array(await file.arrayBuffer());
    const options = {
      linearUnit: "millimeter",
      linearDeflectionType: "absolute_value",
      linearDeflection: 0.12,
      angularDeflection: 0.35,
    };
    const result = extension === "iges" || extension === "igs"
      ? importer.ReadIgesFile(content, options)
      : importer.ReadStepFile(content, options);
    if (!result?.success) throw new Error("CAD-ядро не смогло прочитать модель. Проверьте файл и единицы измерения.");
    clearObjectGroup(cadRoot);
    const { meshCount, dimensions } = addCadMeshes(result);
    activeCadFile = {
      name: file.name,
      size: file.size,
      meshCount,
      dimensions: [dimensions.x, dimensions.y, dimensions.z],
    };
    dom.cadSceneTag.classList.remove("is-hidden");
    dom.cadSceneLabel.textContent = `CAD · ${file.name.length > 22 ? `${file.name.slice(0, 19)}…` : file.name}`;
    dom.cadDetailsCard.classList.remove("is-hidden");
    $("cadDetailsName").textContent = file.name;
    $("cadDimX").textContent = `${round(dimensions.x, 1)} мм`;
    $("cadDimY").textContent = `${round(dimensions.y, 1)} мм`;
    $("cadDimZ").textContent = `${round(dimensions.z, 1)} мм`;
    showCadStatus(`Загружено: ${meshCount} элементов. Модель показана в сцене.`, "loaded");
    state.source = "cad";
    updateAllUI();
    controls.target.set(0.6, 0.95, 0);
    controls.update();
    showToast("CAD-модель импортирована для визуального осмотра.");
  } catch (error) {
    console.error("CAD import failed", error);
    showCadStatus(error.message || "Не удалось импортировать CAD-файл.", "error");
  }
}

function showCadStatus(message, type = "normal") {
  dom.sourceStatus.textContent = message;
  dom.sourceStatus.classList.toggle("is-loaded", type === "loaded");
  dom.sourceStatus.classList.toggle("is-error", type === "error");
}

function removeCadModel() {
  clearObjectGroup(cadRoot);
  activeCadFile = null;
  dom.cadSceneTag.classList.add("is-hidden");
  dom.cadDetailsCard.classList.add("is-hidden");
  showCadStatus("Модель можно будет осмотреть в 3D-сцене. Импорт не запускает расчёт деформации.");
  showToast("CAD-модель убрана из сцены.");
}

function downloadRollProfilesDxf() {
  const rollRadius = clamp(state.rollDiameter * WORLD_SCALE / 2, 0.12, 0.85);
  const halfWidth = rollFaceHalfWidth();
  const profiles = Array.from({ length: state.stations }, (_, index) => {
    const progress = (index + 1) / state.stations;
    return {
      stage: index + 1,
      upper: stationRollContour(progress, true, rollRadius, halfWidth, 96),
      lower: stationRollContour(progress, false, rollRadius, halfWidth, 96),
    };
  });
  const maxRadiusMm = Math.max(...profiles.flatMap((station) => [...station.upper, ...station.lower].map((point) => point.radius / WORLD_SCALE)));
  const axisHalfWidthMm = halfWidth / WORLD_SCALE;
  const columnPitchMm = axisHalfWidthMm * 2 + 60;
  const rowPitchMm = maxRadiusMm * 2 + 44;
  const layers = [
    { name: "0", color: 7 },
    { name: "AXES", color: 8 },
    { name: "LABELS", color: 7 },
    ...profiles.flatMap((station) => [
      { name: `ST${padded(station.stage)}_UPPER`, color: 4 },
      { name: `ST${padded(station.stage)}_LOWER`, color: 1 },
    ]),
  ];
  const entities = [];
  const extents = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const includePoint = (x, y) => {
    extents.minX = Math.min(extents.minX, x);
    extents.minY = Math.min(extents.minY, y);
    extents.maxX = Math.max(extents.maxX, x);
    extents.maxY = Math.max(extents.maxY, y);
  };
  const addPolyline = (layer, points) => {
    const values = ["0", "LWPOLYLINE", "8", layer, "90", String(points.length), "70", "1"];
    for (const point of points) {
      values.push("10", point.x.toFixed(4), "20", point.y.toFixed(4));
      includePoint(point.x, point.y);
    }
    entities.push(...values);
  };
  const addLine = (layer, x1, y1, x2, y2) => {
    entities.push("0", "LINE", "8", layer, "10", x1.toFixed(4), "20", y1.toFixed(4), "30", "0", "11", x2.toFixed(4), "21", y2.toFixed(4), "31", "0");
    includePoint(x1, y1);
    includePoint(x2, y2);
  };
  const addText = (text, x, y, height) => {
    entities.push("0", "TEXT", "8", "LABELS", "10", x.toFixed(4), "20", y.toFixed(4), "30", "0", "40", height.toFixed(3), "1", text, "50", "0");
    includePoint(x, y);
    includePoint(x + text.length * height * 0.65, y + height);
  };

  profiles.forEach((station, index) => {
    const rowY = -index * rowPitchMm;
    for (const [side, contour, column] of [
      ["UPPER", station.upper, 0],
      ["LOWER", station.lower, 1],
    ]) {
      const xOffset = column * columnPitchMm;
      const layer = `ST${padded(station.stage)}_${side}`;
      const positive = contour.map((point) => ({ x: xOffset + point.axial / WORLD_SCALE, y: rowY + point.radius / WORLD_SCALE }));
      const negative = [...contour].reverse().map((point) => ({ x: xOffset + point.axial / WORLD_SCALE, y: rowY - point.radius / WORLD_SCALE }));
      addPolyline(layer, [...positive, ...negative]);
      addLine("AXES", xOffset - axisHalfWidthMm - 8, rowY, xOffset + axisHalfWidthMm + 8, rowY);
      addLine("AXES", xOffset, rowY - maxRadiusMm - 5, xOffset, rowY + maxRadiusMm + 5);
      addText(`ST${padded(station.stage)}_${side}`, xOffset - axisHalfWidthMm, rowY + maxRadiusMm + 13, 6);
    }
  });
  addText(`ROLLFORM_${state.profileType.toUpperCase()}_${state.stations}_STATIONS_MM`, -axisHalfWidthMm, maxRadiusMm + 35, 8);
  addText("GEOMETRIC_ESTIMATE_ONLY_VERIFY_BEFORE_TOOLING", -axisHalfWidthMm, maxRadiusMm + 23, 5);

  const dxf = [
    "0", "SECTION", "2", "HEADER",
    "9", "$ACADVER", "1", "AC1015",
    "9", "$INSUNITS", "70", "4",
    "9", "$MEASUREMENT", "70", "1",
    "9", "$EXTMIN", "10", extents.minX.toFixed(4), "20", extents.minY.toFixed(4), "30", "0",
    "9", "$EXTMAX", "10", extents.maxX.toFixed(4), "20", extents.maxY.toFixed(4), "30", "0",
    "0", "ENDSEC",
    "0", "SECTION", "2", "TABLES",
    "0", "TABLE", "2", "LTYPE", "70", "1",
    "0", "LTYPE", "2", "CONTINUOUS", "70", "0", "3", "Solid line", "72", "65", "73", "0", "40", "0.0",
    "0", "ENDTAB",
    "0", "TABLE", "2", "STYLE", "70", "1",
    "0", "STYLE", "2", "STANDARD", "70", "0", "40", "0", "41", "1", "50", "0", "71", "0", "42", "2.5", "3", "txt", "4", "",
    "0", "ENDTAB",
    "0", "TABLE", "2", "LAYER", "70", String(layers.length),
    ...layers.flatMap((layer) => ["0", "LAYER", "2", layer.name, "70", "0", "62", String(layer.color), "6", "CONTINUOUS"]),
    "0", "ENDTAB", "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES", ...entities, "0", "ENDSEC", "0", "EOF",
  ].join("\r\n") + "\r\n";
  const blob = new Blob([dxf], { type: "application/dxf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `rollform-${state.profileType}-${state.stations}-stations.dxf`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
  showToast(`DXF выгружен: ${state.stations * 2} профилей в отдельных слоях.`);
}

function exportProject() {
  const project = {
    application: "Rollform Studio",
    version: "0.1.0",
    modelType: "geometric-preview",
    mode: state.mode,
    geometrySource: state.source,
    workpiece: {
      material: state.material,
      widthMm: state.stripWidth,
      thicknessMm: state.thickness,
    },
    line: {
      stationCount: state.stations,
      stationPitchMm: state.stationPitch,
    },
    profile: {
      type: state.profileType,
      overallWidthMm: state.profileWidth,
      webWidthMm: state.webWidth,
      wallHeightMm: state.wallHeight,
      lipWidthMm: state.lipWidth,
      bendAngleInputDegrees: state.bendAngle,
      previewBendAngleDegrees: round(effectiveBendAngle(), 2),
      insideRadiusMm: state.bendRadius,
      approximateDevelopedWidthMm: round(developedWidth(), 2),
    },
    rolls: {
      nominalDiameterMm: state.rollDiameter,
      gapMm: state.rollGap,
      axialContourNormalized: state.rollContour.map((point) => ({ x: round(point.x, 3), radiusFactor: round(point.r, 3) })),
      approximateStationProfilesMm: Array.from({ length: state.stations }, (_, index) => {
        const progress = (index + 1) / state.stations;
        const rollRadius = clamp(state.rollDiameter * WORLD_SCALE / 2, 0.12, 0.85);
        const halfWidth = rollFaceHalfWidth();
        const toMillimeters = (contour) => contour.map(({ axial, radius }) => ({
          axialMm: round(axial / WORLD_SCALE, 2),
          radiusMm: round(radius / WORLD_SCALE, 2),
        }));
        return {
          station: index + 1,
          formingProgress: round(progress, 3),
          upper: toMillimeters(stationRollContour(progress, true, rollRadius, halfWidth)),
          lower: toMillimeters(stationRollContour(progress, false, rollRadius, halfWidth)),
        };
      }),
    },
    cadModel: activeCadFile,
    note: "Геометрический предпросмотр. Не является инженерным расчётом деформации.",
  };
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "rollform-project.json";
  link.click();
  URL.revokeObjectURL(url);
  showToast("Параметры проекта экспортированы в JSON.");
}

function downloadSectionSvg() {
  const svg = dom.sectionPreview.cloneNode(true);
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const source = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `section-stage-${padded(state.selectedStage)}.svg`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Сечение сохранено в SVG.");
}

function resetProject() {
  isPlaying = false;
  playbackSpeed = 1;
  dom.playButton.classList.remove("is-playing");
  dom.playLabel.textContent = "Пуск";
  dom.playButton.querySelector(".play-glyph").textContent = "▶";
  dom.speedValue.textContent = "1,0";
  state = createInitialState();
  removeCadModel();
  updateAllUI();
  rebuildModel();
  fitCamera();
  showToast("Параметры макета сброшены.");
}

function start() {
  bindEvents();
  updateAllUI();
  initScene();
  if (renderer) dom.sceneLoading.classList.add("is-ready");
}

start();
