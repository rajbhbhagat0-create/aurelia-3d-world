export type CharacterId = 'freya' | 'amber' | 'matt';

export type AnimationName =
  | 'Idle'
  | 'Walk'
  | 'Run'
  | 'Jump'
  | 'JumpUp'
  | 'RunningJump'
  | 'LeftStrafe'
  | 'RightStrafe'
  | 'LeftStrafeWalk'
  | 'RightStrafeWalk'
  | 'LeftTurn'
  | 'RightTurn';

export type GamePhase = 'loading' | 'select' | 'transitioning' | 'playing';

export type PlayMode = 'onfoot' | 'driving';

export type TimePresetId = 'golden' | 'noon' | 'overcast' | 'night';

export type ForestQualityId = 'performance' | 'balanced' | 'lush';

export interface CharacterMeta {
  id: CharacterId;
  name: string;
  title: string;
  description: string;
  url: string;
  clipCount: number;
  expectedClips: AnimationName[];
  fallbackMap: Partial<Record<AnimationName, AnimationName>>;
  rootBoneName: string;
  lockAxes: Array<'x' | 'y' | 'z'>;
  verticalAxis: 'x' | 'y' | 'z';
  heightMeters: number;
  capsuleRadius: number;
  naturalWalkSpeed: number;
  naturalRunSpeed: number;
  naturalStrafeWalkSpeed: number;
  naturalStrafeRunSpeed: number;
  accentColor: string;
  hasFallbacks: boolean;
}

export interface ColliderOBB {
  kind: 'obb';
  label: string;
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  yaw: number;
  maxY: number;
}

export interface ColliderCylinder {
  kind: 'cylinder';
  label: string;
  x: number;
  z: number;
  radius: number;
  maxY: number;
}

export type WorldCollider = ColliderOBB | ColliderCylinder;

export interface LandmarkPoint {
  id: string;
  label: string;
  x: number;
  z: number;
  color: string;
}

export interface VehicleTelemetry {
  speedKmh: number;
  gear: number;
  rpmNorm: number;
  boosting: boolean;
  drifting: boolean;
  headlightsOn: boolean;
}

export interface HudTelemetry {
  mode: PlayMode;
  fps: number;
  activeClip: string;
  requestedClip: string;
  isFallback: boolean;
  speed: number;
  grounded: boolean;
  inWater: boolean;
  pointerLocked: boolean;
  cameraYaw: number;
  playerX: number;
  playerZ: number;
  nearCar: boolean;
  vehicle: VehicleTelemetry | null;
}
