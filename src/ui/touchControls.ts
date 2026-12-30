import type { PlayMode } from '../types';
import { isTouchDevice } from '../utils/mobile';

export interface VirtualInputState {
  /** Analog X in [-1, 1] (-1 left, +1 right) */
  moveX: number;
  /** Analog Y in [-1, 1] (+1 forward/up, -1 back/down) */
  moveY: number;
  /** Normalized radial deflection 0..1 */
  magnitude: number;
  /** True when joystick is pushed to outer ring (> 0.68) */
  sprint: boolean;
  jumpPressed: boolean;
  gas: boolean;
  brake: boolean;
  nitro: boolean;
  drift: boolean;
}

export interface TouchControlsCallbacks {
  onToggleVehicle: () => void;
  onCameraDrag: (dx: number, dy: number) => void;
}

/**
 * Translucent glassmorphic virtual touch controls that auto-show ONLY on touch devices / mobile viewports.
 * Uses Pointer Events with per-pointer IDs so multi-touch (move + orbit + jump / gas + nitro + drift) works smoothly.
 */
export class TouchControls {
  public readonly state: VirtualInputState = {
    moveX: 0,
    moveY: 0,
    magnitude: 0,
    sprint: false,
    jumpPressed: false,
    gas: false,
    brake: false,
    nitro: false,
    drift: false,
  };

  private root: HTMLElement;
  private joyZone: HTMLElement;
  private joyBase: HTMLElement;
  private joyKnob: HTMLElement;
  private footCluster: HTMLElement;
  private carCluster: HTMLElement;
  private enterBtn: HTMLButtonElement;
  private enabled = false;
  private visible = false;
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private readonly maxRadius = 46;

  private orbitPointerId: number | null = null;
  private orbitLastX = 0;
  private orbitLastY = 0;

  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: TouchControlsCallbacks;

  constructor(container: HTMLElement, canvas: HTMLCanvasElement, callbacks: TouchControlsCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.enabled = isTouchDevice();

    this.root = document.createElement('div');
    this.root.className = 'touch-controls hidden';
    if (this.enabled) {
      this.root.dataset.touchEnabled = 'true';
    }

    // Left floating analog joystick (Walk lightly / Run at outer edge)
    this.joyZone = document.createElement('div');
    this.joyZone.className = 'touch-joystick-zone';
    this.joyBase = document.createElement('div');
    this.joyBase.className = 'touch-joystick-base';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'touch-joystick-knob';
    this.joyBase.appendChild(this.joyKnob);
    this.joyZone.appendChild(this.joyBase);

    // Right cluster — ON FOOT (Jump + context-sensitive Enter McLaren)
    this.footCluster = document.createElement('div');
    this.footCluster.className = 'touch-right-cluster';

    this.enterBtn = document.createElement('button');
    this.enterBtn.type = 'button';
    this.enterBtn.className = 'touch-btn touch-btn-accent touch-enter-btn hidden';
    this.enterBtn.innerHTML = `<span class="t-key">F</span><span>Drive</span>`;
    this.enterBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleVehicle();
    });

    const jumpBtn = this.makeHoldButton('Jump', 'touch-btn touch-btn-jump', (down) => {
      if (down) this.state.jumpPressed = true;
    });

    this.footCluster.append(this.enterBtn, jumpBtn);

    // Right cluster — DRIVING MCLAREN (Gas, Brake/Rev, Nitro, Drift, Exit F)
    this.carCluster = document.createElement('div');
    this.carCluster.className = 'touch-drive-cluster hidden';

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'touch-btn touch-btn-sm touch-btn-exit';
    exitBtn.innerHTML = `<span class="t-key">F</span><span>Exit</span>`;
    exitBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onToggleVehicle();
    });

    const nitroBtn = this.makeHoldButton('Nitro', 'touch-btn touch-btn-sm touch-btn-nitro', (down) => {
      this.state.nitro = down;
    });
    const driftBtn = this.makeHoldButton('Drift', 'touch-btn touch-btn-sm touch-btn-drift', (down) => {
      this.state.drift = down;
    });
    const brakeBtn = this.makeHoldButton('Brake', 'touch-btn touch-btn-pedal touch-btn-brake', (down) => {
      this.state.brake = down;
    });
    const gasBtn = this.makeHoldButton('Gas', 'touch-btn touch-btn-pedal touch-btn-gas', (down) => {
      this.state.gas = down;
    });

    const topRow = document.createElement('div');
    topRow.className = 'touch-drive-row';
    topRow.append(exitBtn, nitroBtn, driftBtn);
    const pedalRow = document.createElement('div');
    pedalRow.className = 'touch-drive-row';
    pedalRow.append(brakeBtn, gasBtn);
    this.carCluster.append(topRow, pedalRow);

    this.root.append(this.joyZone, this.footCluster, this.carCluster);
    container.appendChild(this.root);

    this.bindJoystick();
    this.bindCameraTouchOrbit();

    // Auto-detect first touch event dynamically (handles hybrid 2-in-1 devices & DevTools touch toggle!)
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' && !this.enabled) {
          this.enabled = true;
          this.syncVisibility();
        }
      },
      { passive: true },
    );
  }

  private makeHoldButton(label: string, className: string, onChange: (down: boolean) => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    const setDown = (down: boolean) => {
      btn.classList.toggle('active', down);
      onChange(down);
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.setPointerCapture?.(e.pointerId);
      setDown(true);
    });
    const release = (e: PointerEvent) => {
      e.preventDefault();
      setDown(false);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', (e) => {
      if (e.buttons === 0) setDown(false);
    });
    return btn;
  }

  private bindJoystick(): void {
    this.joyZone.addEventListener('pointerdown', (e) => {
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      this.joyZone.setPointerCapture?.(e.pointerId);
      const rect = this.joyBase.getBoundingClientRect();
      this.joyCenterX = rect.left + rect.width * 0.5;
      this.joyCenterY = rect.top + rect.height * 0.5;
      this.joyBase.classList.add('active');
      this.updateJoystick(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoystick(e.clientX, e.clientY);
    });

    const reset = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyBase.classList.remove('active', 'running');
      this.joyKnob.style.transform = 'translate(-50%, -50%)';
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.state.magnitude = 0;
      this.state.sprint = false;
    };
    this.joyZone.addEventListener('pointerup', reset);
    this.joyZone.addEventListener('pointercancel', reset);
  }

  private updateJoystick(clientX: number, clientY: number): void {
    const dx = clientX - this.joyCenterX;
    const dy = clientY - this.joyCenterY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, this.maxRadius);
    const angle = Math.atan2(dy, dx);
    const ox = Math.cos(angle) * clamped;
    const oy = Math.sin(angle) * clamped;
    this.joyKnob.style.transform = `translate(calc(-50% + ${ox.toFixed(1)}px), calc(-50% + ${oy.toFixed(1)}px))`;

    const norm = clamped / this.maxRadius;
    if (norm < 0.12) {
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.state.magnitude = 0;
      this.state.sprint = false;
      this.joyBase.classList.remove('running');
      return;
    }
    this.state.moveX = ox / this.maxRadius;
    this.state.moveY = -oy / this.maxRadius; // up on screen = +1 forward
    this.state.magnitude = norm;
    this.state.sprint = norm >= 0.68; // push lightly = Walk, outer edge = Run!
    this.joyBase.classList.toggle('running', this.state.sprint);
  }

  private bindCameraTouchOrbit(): void {
    this.canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch' || !this.visible) return;
        if (this.orbitPointerId !== null) return;
        this.orbitPointerId = e.pointerId;
        this.orbitLastX = e.clientX;
        this.orbitLastY = e.clientY;
      },
      { passive: true },
    );

    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== this.orbitPointerId || !this.visible) return;
        const dx = e.clientX - this.orbitLastX;
        const dy = e.clientY - this.orbitLastY;
        this.orbitLastX = e.clientX;
        this.orbitLastY = e.clientY;
        this.callbacks.onCameraDrag(dx, dy);
      },
      { passive: true },
    );

    const endOrbit = (e: PointerEvent) => {
      if (e.pointerId === this.orbitPointerId) this.orbitPointerId = null;
    };
    window.addEventListener('pointerup', endOrbit, { passive: true });
    window.addEventListener('pointercancel', endOrbit, { passive: true });
  }

  public setPlayingVisible(visible: boolean): void {
    this.visible = visible;
    this.syncVisibility();
  }

  private syncVisibility(): void {
    const show = this.enabled && this.visible;
    this.root.classList.toggle('hidden', !show);
    if (!show) {
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.state.magnitude = 0;
      this.state.sprint = false;
      this.state.gas = false;
      this.state.brake = false;
      this.state.nitro = false;
      this.state.drift = false;
      this.state.jumpPressed = false;
    }
  }

  public updateMode(mode: PlayMode, nearCar: boolean): void {
    const driving = mode === 'driving';
    this.footCluster.classList.toggle('hidden', driving);
    this.carCluster.classList.toggle('hidden', !driving);
    this.enterBtn.classList.toggle('hidden', driving || !nearCar);
  }

  public consumeJump(): boolean {
    if (!this.state.jumpPressed) return false;
    this.state.jumpPressed = false;
    return true;
  }
}
