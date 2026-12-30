import type {
  AnimationName,
  CharacterId,
  CharacterMeta,
  ForestQualityId,
  LandmarkPoint,
  TimePresetId,
} from './types';

const FULL_CLIPS: AnimationName[] = [
  'Idle',
  'Walk',
  'Run',
  'Jump',
  'JumpUp',
  'RunningJump',
  'LeftStrafe',
  'RightStrafe',
  'LeftStrafeWalk',
  'RightStrafeWalk',
  'LeftTurn',
  'RightTurn',
];

const MATT_CLIPS: AnimationName[] = [
  'Idle',
  'Walk',
  'Run',
  'Jump',
  'LeftStrafe',
  'RightStrafe',
  'LeftStrafeWalk',
  'RightStrafeWalk',
  'LeftTurn',
  'RightTurn',
];

export const CHARACTERS: Record<CharacterId, CharacterMeta> = {
  freya: {
    id: 'freya',
    name: 'Freya',
    title: 'Highland Scout',
    description: 'Agile Rigify explorer with full 12-clip locomotion, jump vaults, and lateral strafe blends.',
    url: '/assets/characters/Freya.glb',
    clipCount: 12,
    expectedClips: FULL_CLIPS,
    fallbackMap: {},
    rootBoneName: 'DEF-spine',
    lockAxes: ['x', 'z'],
    verticalAxis: 'y',
    heightMeters: 1.72,
    capsuleRadius: 0.32,
    naturalWalkSpeed: 1.5,
    naturalRunSpeed: 3.35,
    naturalStrafeWalkSpeed: 1.72,
    naturalStrafeRunSpeed: 3.1,
    accentColor: '#e8b976',
    hasFallbacks: false,
  },
  amber: {
    id: 'amber',
    name: 'Amber',
    title: 'Valley Explorer',
    description: 'Detailed expedition explorer with all 12 motion clips, crisp PBR skin shaders, and running jumps.',
    url: '/assets/characters/Amber.glb',
    clipCount: 12,
    expectedClips: FULL_CLIPS,
    fallbackMap: {},
    rootBoneName: 'CC_Base_Hip',
    lockAxes: ['x', 'y'],
    verticalAxis: 'z',
    heightMeters: 1.68,
    capsuleRadius: 0.32,
    naturalWalkSpeed: 1.56,
    naturalRunSpeed: 3.44,
    naturalStrafeWalkSpeed: 1.81,
    naturalStrafeRunSpeed: 3.2,
    accentColor: '#7ec4cf',
    hasFallbacks: false,
  },
  matt: {
    id: 'matt',
    name: 'Matt',
    title: 'Timberline Ranger',
    description: 'Broad-shouldered ranger with 10 clips; JumpUp and RunningJump automatically fall back to Jump.',
    url: '/assets/characters/Matt.glb',
    clipCount: 10,
    expectedClips: MATT_CLIPS,
    fallbackMap: {
      JumpUp: 'Jump',
      RunningJump: 'Jump',
    },
    rootBoneName: 'CC_Base_Hip',
    lockAxes: ['x', 'y'],
    verticalAxis: 'z',
    heightMeters: 1.9,
    capsuleRadius: 0.35,
    naturalWalkSpeed: 1.71,
    naturalRunSpeed: 4.41,
    naturalStrafeWalkSpeed: 1.78,
    naturalStrafeRunSpeed: 3.4,
    accentColor: '#98c78d',
    hasFallbacks: true,
  },
};

export const CHARACTER_ORDER: CharacterId[] = ['freya', 'amber', 'matt'];

export const ENV_ASSETS = {
  fantasyHouse: '/assets/environment/fantasy_house.glb',
  houseModern: '/assets/environment/house_modern.glb',
  treeGledista: '/assets/environment/tree_gledista.glb',
  treeCarpinus: '/assets/environment/tree_carpinus.glb',
  treeAmericanElm: '/assets/environment/tree_american_elm.glb',
  forestPack: '/assets/environment/forest_pack.glb',
  grassPack: '/assets/environment/grass_pack.glb',
} as const;

export const VEHICLE_ASSETS = {
  mclaren: '/assets/vehicles/mclaren.glb',
} as const;

export const GROUND_TEXTURES = {
  diffuse: '/assets/textures/ground/ground_diffuse.jpg',
  normal: '/assets/textures/ground/ground_normal.jpg',
  roughness: '/assets/textures/ground/ground_roughness.jpg',
  ao: '/assets/textures/ground/ground_ao.jpg',
  displacement: '/assets/textures/ground/ground_displacement.jpg',
} as const;

export const WORLD_CONFIG = {
  terrainSize: 440,
  terrainSegments: 256,
  playableRadius: 196,
  waterLevel: 0.0,
  villageElevation: 2.1,
  spawnPoint: { x: 0, z: 7.5 },
  showcasePoint: { x: 0, z: 7.5 },
  lakeCenter: { x: -4.0, z: 54.0 },
  lakeRadiusX: 36.0,
  lakeRadiusZ: 22.0,
  fantasyHouse: {
    x: -16.0,
    z: -13.0,
    yaw: 0.42,
    scale: 1.0,
  },
  houseModern: {
    x: 17.8,
    z: -13.5,
    yaw: -0.44,
    scale: 0.96,
  },
  mclarenSpawn: {
    x: 8.8,
    z: 6.2,
    yaw: -1.18, // angled sleekly toward the sweeping valley road right beside courtyard & houses
  },
  pier: {
    x: -2.0,
    z: 30.8,
    width: 3.1,
    length: 12.2,
    deckY: 0.92,
  },
  firepit: {
    x: 0.0,
    z: -4.8,
  },
} as const;

export const LANDMARKS: LandmarkPoint[] = [
  { id: 'cottage', label: 'Cottage', x: WORLD_CONFIG.fantasyHouse.x, z: WORLD_CONFIG.fantasyHouse.z, color: '#e8b976' },
  { id: 'villa', label: 'Villa', x: WORLD_CONFIG.houseModern.x, z: WORLD_CONFIG.houseModern.z, color: '#7ec4cf' },
  { id: 'mclaren', label: 'McLaren', x: WORLD_CONFIG.mclarenSpawn.x, z: WORLD_CONFIG.mclarenSpawn.z, color: '#ff7043' },
  { id: 'lake', label: 'Lake', x: WORLD_CONFIG.lakeCenter.x, z: WORLD_CONFIG.lakeCenter.z, color: '#5fa8d3' },
];

export interface ForestBudget {
  label: string;
  gledista: number;
  carpinus: number;
  elm: number;
  forestPackTreesPerSpecies: number; // 7 distinct real tree species inside forest_pack.glb
  shadowTreesPerSpecies: number;
  rocksPerSpecies: number;
  grassChunksRadius: number; // distance cull radius in meters for real 3D grass_pack.glb
  grassPerType: number;
}

/**
 * 100% real 3D GLB trees & grass_pack.glb meshes (ZERO fake cartoon trees or triangle spikes!).
 * Designed for 60–100+ FPS on RTX 5060 Ti with spatial chunk culling on grass and smart shadow splits on trees.
 */
export const FOREST_PRESETS: Record<ForestQualityId, ForestBudget> = {
  performance: {
    label: 'Fast',
    gledista: 8,
    carpinus: 8,
    elm: 6,
    forestPackTreesPerSpecies: 10, // 7*10 + 22 = 92 real GLB trees
    shadowTreesPerSpecies: 3,
    rocksPerSpecies: 14,
    grassChunksRadius: 56,
    grassPerType: 520,
  },
  balanced: {
    label: 'Balanced',
    gledista: 14,
    carpinus: 14,
    elm: 10,
    forestPackTreesPerSpecies: 18, // 7*18 + 38 = 164 real GLB trees
    shadowTreesPerSpecies: 5,
    rocksPerSpecies: 22,
    grassChunksRadius: 72,
    grassPerType: 920,
  },
  lush: {
    label: 'Ultra',
    gledista: 20,
    carpinus: 20,
    elm: 14,
    forestPackTreesPerSpecies: 26, // 7*26 + 54 = 236 real GLB trees
    shadowTreesPerSpecies: 7,
    rocksPerSpecies: 30,
    grassChunksRadius: 88,
    grassPerType: 1450,
  },
};

export interface TimeOfDayConfig {
  id: TimePresetId;
  label: string;
  elevationDeg: number;
  azimuthDeg: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  bloomStrength: number;
  bloomThreshold: number;
  windowGlowIntensity: number;
  lanternIntensity: number;
  carLightsOn: boolean;
  starOpacity: number;
  waterShallowColor: number;
  waterDeepColor: number;
  skyTopTint?: number;
  skyHorizonTint?: number;
}

export const TIME_ORDER: TimePresetId[] = ['golden', 'noon', 'overcast', 'night'];

export const TIME_PRESETS: Record<TimePresetId, TimeOfDayConfig> = {
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    elevationDeg: 13.5,
    azimuthDeg: -124,
    turbidity: 6.4,
    rayleigh: 2.45,
    mieCoefficient: 0.0055,
    mieDirectionalG: 0.85,
    sunColor: 0xffd092,
    sunIntensity: 3.3,
    hemiSkyColor: 0x9ec4e8,
    hemiGroundColor: 0x735b3f,
    hemiIntensity: 0.92,
    rimColor: 0xb7d4f6,
    rimIntensity: 0.55,
    fogColor: 0xdcc5a8,
    fogDensity: 0.0041,
    exposure: 0.96,
    bloomStrength: 0.16,
    bloomThreshold: 0.92,
    windowGlowIntensity: 3.8,
    lanternIntensity: 3.2,
    carLightsOn: false,
    starOpacity: 0.0,
    waterShallowColor: 0x3f8b8c,
    waterDeepColor: 0x163242,
  },
  noon: {
    id: 'noon',
    label: 'High Noon',
    elevationDeg: 58.0,
    azimuthDeg: -38,
    turbidity: 2.4,
    rayleigh: 1.25,
    mieCoefficient: 0.0032,
    mieDirectionalG: 0.72,
    sunColor: 0xfff8ed,
    sunIntensity: 3.55,
    hemiSkyColor: 0xc2e2ff,
    hemiGroundColor: 0x5c6a4a,
    hemiIntensity: 1.08,
    rimColor: 0xd7ebff,
    rimIntensity: 0.35,
    fogColor: 0xcaddeb,
    fogDensity: 0.0024,
    exposure: 0.94,
    bloomStrength: 0.1,
    bloomThreshold: 0.96,
    windowGlowIntensity: 1.2,
    lanternIntensity: 0.8,
    carLightsOn: false,
    starOpacity: 0.0,
    waterShallowColor: 0x3c9aa8,
    waterDeepColor: 0x123f5c,
  },
  overcast: {
    id: 'overcast',
    label: 'Misty Woods',
    elevationDeg: 28.0,
    azimuthDeg: 68,
    turbidity: 14.0,
    rayleigh: 0.85,
    mieCoefficient: 0.018,
    mieDirectionalG: 0.6,
    sunColor: 0xd8e0e6,
    sunIntensity: 1.35,
    hemiSkyColor: 0x9aa9b4,
    hemiGroundColor: 0x454d40,
    hemiIntensity: 1.28,
    rimColor: 0xb0c2cc,
    rimIntensity: 0.4,
    fogColor: 0x9ca9b0,
    fogDensity: 0.0092,
    exposure: 1.0,
    bloomStrength: 0.14,
    bloomThreshold: 0.9,
    windowGlowIntensity: 6.5,
    lanternIntensity: 5.5,
    carLightsOn: true,
    starOpacity: 0.0,
    waterShallowColor: 0x4c686e,
    waterDeepColor: 0x1a282e,
    skyTopTint: 0x6f7f8c,
    skyHorizonTint: 0xa2afb6,
  },
  night: {
    id: 'night',
    label: 'Blue Hour / Night',
    elevationDeg: 18.0,
    azimuthDeg: 140,
    turbidity: 2.0,
    rayleigh: 0.6,
    mieCoefficient: 0.002,
    mieDirectionalG: 0.82,
    sunColor: 0x7ea6e0,
    sunIntensity: 0.88, // crisp silver moonlight
    hemiSkyColor: 0x263a64,
    hemiGroundColor: 0x151b24,
    hemiIntensity: 0.68,
    rimColor: 0x567ab8,
    rimIntensity: 0.48,
    fogColor: 0x142138,
    fogDensity: 0.0056,
    exposure: 1.05,
    bloomStrength: 0.34,
    bloomThreshold: 0.78,
    windowGlowIntensity: 14.0,
    lanternIntensity: 11.5,
    carLightsOn: true,
    starOpacity: 0.92,
    waterShallowColor: 0x1b344d,
    waterDeepColor: 0x091220,
    skyTopTint: 0x070d1e,
    skyHorizonTint: 0x1a2d4e,
  },
};
