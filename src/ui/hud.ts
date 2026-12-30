import { CHARACTERS, CHARACTER_ORDER, FOREST_PRESETS, LANDMARKS, TIME_PRESETS } from '../config';
import type { CharacterId, ForestQualityId, GamePhase, HudTelemetry, PlayMode, TimePresetId } from '../types';

export interface HudCallbacks {
  onSelectCharacter: (id: CharacterId) => void;
  onEnterWorld: () => void;
  onReturnToSelect: () => void;
  onCycleTime: () => void;
  onCycleQuality: () => void;
}

export class GameHUD {
  private root: HTMLElement;
  private loadingEl: HTMLElement;
  private loadingFill: HTMLElement;
  private loadingLabel: HTMLElement;
  private selectEl: HTMLElement;
  private cardEls = new Map<CharacterId, HTMLButtonElement>();
  private captionEl: HTMLElement;
  private playEl: HTMLElement;
  private hudCharName: HTMLElement;
  private hudClip: HTMLElement;
  private hudFps: HTMLElement;
  private hudStateTag: HTMLElement;
  private timeBtn: HTMLButtonElement;
  private qualityBtn: HTMLButtonElement;
  private keybindBar: HTMLElement;
  private drivePrompt: HTMLElement;
  private carCluster: HTMLElement;
  private clusterSpeed: HTMLElement;
  private clusterGear: HTMLElement;
  private clusterRpm: HTMLElement;
  private badgeBoost: HTMLElement;
  private badgeDrift: HTMLElement;
  private badgeLights: HTMLElement;
  private compassBlips: Array<{ el: HTMLElement; x: number; z: number }> = [];
  private compassCardinals: Array<{ el: HTMLElement; angle: number }> = [];
  private helpForceShown = false;
  private dimTimeout: number | null = null;
  private lastMode: PlayMode = 'onfoot';

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.root = container;

    // 1. Loading overlay
    this.loadingEl = document.createElement('div');
    this.loadingEl.className = 'loading-veil';
    this.loadingEl.innerHTML = `
      <div class="loading-brand">Aurelia</div>
      <div class="loading-subtitle">Open-World Exploration · V2</div>
      <div class="loading-bar-wrap"><div class="loading-bar-fill"></div></div>
      <div class="loading-label">Preparing real-world assets...</div>
    `;
    this.loadingFill = this.loadingEl.querySelector('.loading-bar-fill') as HTMLElement;
    this.loadingLabel = this.loadingEl.querySelector('.loading-label') as HTMLElement;
    this.root.appendChild(this.loadingEl);

    // 2. Character selection glassmorphic overlay
    this.selectEl = document.createElement('div');
    this.selectEl.className = 'select-overlay hidden';
    const top = document.createElement('div');
    top.className = 'select-top';
    top.innerHTML = `
      <div class="brand-lockup">
        <div class="brand-title">Aurelia</div>
        <div class="brand-sub">Highland Valley · V2</div>
      </div>
      <div class="showcase-hint">Drag to orbit showcase</div>
    `;

    const bottom = document.createElement('div');
    bottom.className = 'select-bottom';
    const cardsWrap = document.createElement('div');
    cardsWrap.className = 'char-cards';
    for (const id of CHARACTER_ORDER) {
      const meta = CHARACTERS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-card';
      btn.dataset.character = id;
      btn.style.setProperty('--char-accent', meta.accentColor);
      btn.innerHTML = `
        <div class="char-card-head">
          <span class="char-name">${meta.name}</span>
          <span class="char-dot"></span>
        </div>
        <div class="char-role">${meta.title}</div>
        <div class="char-meta-row">
          <span class="char-badge">${meta.clipCount} Clips</span>
          <span class="char-badge">${meta.heightMeters.toFixed(2)}m</span>
          ${meta.hasFallbacks ? '<span class="char-badge fallback">Jump Fallback</span>' : ''}
        </div>
      `;
      btn.addEventListener('click', () => callbacks.onSelectCharacter(id));
      cardsWrap.appendChild(btn);
      this.cardEls.set(id, btn);
    }

    const enterPanel = document.createElement('div');
    enterPanel.className = 'enter-panel';
    this.captionEl = document.createElement('div');
    this.captionEl.className = 'selected-caption';
    const enterBtn = document.createElement('button');
    enterBtn.type = 'button';
    enterBtn.className = 'enter-btn';
    enterBtn.innerHTML = `<span>Enter World</span><span aria-hidden="true">→</span>`;
    enterBtn.addEventListener('click', () => callbacks.onEnterWorld());
    enterPanel.append(this.captionEl, enterBtn);

    bottom.append(cardsWrap, enterPanel);
    this.selectEl.append(top, bottom);
    this.root.appendChild(this.selectEl);

    // 3. In-world gameplay HUD
    this.playEl = document.createElement('div');
    this.playEl.className = 'play-hud hidden';

    const hudTop = document.createElement('div');
    hudTop.className = 'hud-top';

    const leftPill = document.createElement('div');
    leftPill.className = 'hud-pill';
    this.hudCharName = document.createElement('span');
    this.hudCharName.className = 'hud-char-name';
    this.hudClip = document.createElement('span');
    this.hudClip.className = 'hud-clip';
    this.hudStateTag = document.createElement('span');
    this.hudStateTag.className = 'hud-fps';
    this.hudFps = document.createElement('span');
    this.hudFps.className = 'hud-fps';
    leftPill.append(
      this.hudCharName,
      this.makeSep(),
      this.hudClip,
      this.makeSep(),
      this.hudStateTag,
      this.makeSep(),
      this.hudFps,
    );

    const actions = document.createElement('div');
    actions.className = 'hud-actions';

    this.timeBtn = document.createElement('button');
    this.timeBtn.type = 'button';
    this.timeBtn.className = 'hud-btn';
    this.timeBtn.addEventListener('click', () => callbacks.onCycleTime());

    this.qualityBtn = document.createElement('button');
    this.qualityBtn.type = 'button';
    this.qualityBtn.className = 'hud-btn';
    this.qualityBtn.addEventListener('click', () => callbacks.onCycleQuality());

    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = 'hud-btn';
    helpBtn.textContent = 'Controls';
    helpBtn.addEventListener('click', () => {
      this.helpForceShown = !this.helpForceShown;
      this.keybindBar.classList.toggle('dimmed', !this.helpForceShown);
    });

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'hud-btn';
    switchBtn.textContent = 'Characters';
    switchBtn.addEventListener('click', () => callbacks.onReturnToSelect());

    actions.append(this.timeBtn, this.qualityBtn, helpBtn, switchBtn);
    hudTop.append(leftPill, actions);

    // Floating McLaren enter prompt
    this.drivePrompt = document.createElement('div');
    this.drivePrompt.className = 'drive-prompt';
    this.drivePrompt.innerHTML = `<span>Press</span><span class="kbd">F</span><span>to Drive McLaren P1 GTR</span>`;
    this.playEl.appendChild(this.drivePrompt);

    // Digital supercar speedometer cluster
    this.carCluster = document.createElement('div');
    this.carCluster.className = 'car-cluster';
    this.carCluster.innerHTML = `
      <div class="cluster-main">
        <div><span class="cluster-speed">0</span><span class="cluster-unit">KM/H</span></div>
        <div class="cluster-gear">G1</div>
      </div>
      <div class="cluster-rpm-track"><div class="cluster-rpm-fill"></div></div>
      <div class="cluster-badges">
        <span class="c-badge badge-boost">TURBO</span>
        <span class="c-badge badge-drift">DRIFT</span>
        <span class="c-badge badge-lights">LIGHTS</span>
      </div>
    `;
    this.clusterSpeed = this.carCluster.querySelector('.cluster-speed') as HTMLElement;
    this.clusterGear = this.carCluster.querySelector('.cluster-gear') as HTMLElement;
    this.clusterRpm = this.carCluster.querySelector('.cluster-rpm-fill') as HTMLElement;
    this.badgeBoost = this.carCluster.querySelector('.badge-boost') as HTMLElement;
    this.badgeDrift = this.carCluster.querySelector('.badge-drift') as HTMLElement;
    this.badgeLights = this.carCluster.querySelector('.badge-lights') as HTMLElement;
    this.playEl.appendChild(this.carCluster);

    const hudBottom = document.createElement('div');
    hudBottom.className = 'hud-bottom';

    const compassWrap = document.createElement('div');
    compassWrap.className = 'compass-wrap';
    const cardinals: Array<[string, number, boolean]> = [
      ['N', Math.PI, true],
      ['E', Math.PI * 0.5, false],
      ['S', 0, false],
      ['W', -Math.PI * 0.5, false],
    ];
    for (const [label, angle, isNorth] of cardinals) {
      const el = document.createElement('span');
      el.className = `compass-cardinal${isNorth ? ' north' : ''}`;
      el.textContent = label;
      compassWrap.appendChild(el);
      this.compassCardinals.push({ el, angle });
    }
    for (const lm of LANDMARKS) {
      const blip = document.createElement('span');
      blip.className = 'compass-blip';
      blip.style.background = lm.color;
      blip.style.color = lm.color;
      blip.title = lm.label;
      compassWrap.appendChild(blip);
      this.compassBlips.push({ el: blip, x: lm.x, z: lm.z });
    }
    const arrow = document.createElement('span');
    arrow.className = 'compass-center';
    compassWrap.appendChild(arrow);

    this.keybindBar = document.createElement('div');
    this.keybindBar.className = 'keybind-bar';
    this.renderKeybinds('onfoot');

    hudBottom.append(compassWrap, this.keybindBar);
    this.playEl.append(hudTop, hudBottom);
    this.root.appendChild(this.playEl);

    this.setSelectedCharacter('freya');
    this.setTimeLabel('golden');
    this.setQualityLabel('balanced');
  }

  private renderKeybinds(mode: PlayMode): void {
    if (mode === 'driving') {
      this.keybindBar.innerHTML = `
        <span><span class="kbd">W/S</span>Gas / Brake</span>
        <span><span class="kbd">A/D</span>Steer</span>
        <span><span class="kbd">Shift</span>Turbo Boost</span>
        <span><span class="kbd">Space</span>Handbrake Drift</span>
        <span><span class="kbd">F</span>Exit Car</span>
      `;
    } else {
      this.keybindBar.innerHTML = `
        <span><span class="kbd">WASD</span>Move</span>
        <span><span class="kbd">Shift</span>Sprint</span>
        <span><span class="kbd">Space</span>Jump</span>
        <span><span class="kbd">F</span>Drive McLaren</span>
        <span><span class="kbd">Mouse</span>Orbit / Lock</span>
        <span><span class="kbd">Scroll</span>Zoom</span>
      `;
    }
  }

  private makeSep(): HTMLElement {
    const s = document.createElement('span');
    s.className = 'hud-sep';
    return s;
  }

  public setLoading(fraction: number, label: string): void {
    const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
    this.loadingFill.style.width = `${pct}%`;
    this.loadingLabel.textContent = `${label} (${pct}%)`;
  }

  public setPhase(phase: GamePhase): void {
    this.loadingEl.classList.toggle('hidden', phase !== 'loading');
    this.selectEl.classList.toggle('hidden', phase !== 'select');
    this.playEl.classList.toggle('hidden', phase !== 'playing');

    if (this.dimTimeout !== null) {
      window.clearTimeout(this.dimTimeout);
      this.dimTimeout = null;
    }
    if (phase === 'playing') {
      this.helpForceShown = false;
      this.keybindBar.classList.remove('dimmed');
      this.dimTimeout = window.setTimeout(() => {
        if (!this.helpForceShown) this.keybindBar.classList.add('dimmed');
      }, 9000);
    }
  }

  public setSelectedCharacter(id: CharacterId): void {
    const meta = CHARACTERS[id];
    for (const [cid, el] of this.cardEls) {
      el.classList.toggle('active', cid === id);
    }
    this.captionEl.textContent = meta.description;
    this.hudCharName.textContent = meta.name;
  }

  public setTimeLabel(id: TimePresetId): void {
    this.timeBtn.textContent = TIME_PRESETS[id].label;
  }

  public setQualityLabel(id: ForestQualityId): void {
    this.qualityBtn.textContent = `Forest: ${FOREST_PRESETS[id].label}`;
  }

  public updateTelemetry(t: HudTelemetry): void {
    if (t.mode !== this.lastMode) {
      this.lastMode = t.mode;
      this.renderKeybinds(t.mode);
      this.keybindBar.classList.remove('dimmed');
    }

    if (t.mode === 'driving' && t.vehicle) {
      this.hudCharName.textContent = 'McLaren P1 GTR';
      this.hudClip.textContent = t.vehicle.boosting ? 'TURBO BOOST' : t.vehicle.drifting ? 'DRIFTING' : `Gear ${t.vehicle.gear}`;
      this.hudClip.classList.toggle('fallback', t.vehicle.drifting || t.vehicle.boosting);
      this.hudStateTag.textContent = `${t.vehicle.speedKmh} km/h`;
      this.drivePrompt.classList.remove('visible');
      this.carCluster.classList.add('visible');
      this.clusterSpeed.textContent = String(t.vehicle.speedKmh);
      this.clusterGear.textContent = `G${t.vehicle.gear}`;
      this.clusterRpm.style.width = `${Math.round(t.vehicle.rpmNorm * 100)}%`;
      this.badgeBoost.classList.toggle('on-boost', t.vehicle.boosting);
      this.badgeDrift.classList.toggle('on-drift', t.vehicle.drifting);
      this.badgeLights.classList.toggle('on-lights', t.vehicle.headlightsOn);
    } else {
      this.hudClip.textContent = t.isFallback ? `${t.activeClip} · fallback` : t.activeClip;
      this.hudClip.title = t.isFallback ? `${t.requestedClip} not in clip set; using ${t.activeClip}` : t.activeClip;
      this.hudClip.classList.toggle('fallback', t.isFallback);
      this.hudStateTag.textContent = t.inWater ? 'Wading' : t.grounded ? `${t.speed.toFixed(1)} m/s` : 'Airborne';
      this.drivePrompt.classList.toggle('visible', t.nearCar);
      this.carCluster.classList.remove('visible');
    }

    this.hudFps.textContent = `${Math.round(t.fps)} FPS`;

    const cx = 41;
    const cy = 41;
    const rCard = 30;
    for (const c of this.compassCardinals) {
      // Standard clockwise map compass: when facing N (yaw=PI), E sits on the right (+X), W on the left (-X)
      const rel = t.cameraYaw - c.angle;
      c.el.style.left = `${cx + Math.sin(rel) * rCard}px`;
      c.el.style.top = `${cy - Math.cos(rel) * rCard}px`;
    }
    const rBlip = 22;
    for (const b of this.compassBlips) {
      const bearing = Math.atan2(b.x - t.playerX, b.z - t.playerZ);
      const rel = t.cameraYaw - bearing;
      b.el.style.left = `${cx + Math.sin(rel) * rBlip}px`;
      b.el.style.top = `${cy - Math.cos(rel) * rBlip}px`;
    }
  }
}
