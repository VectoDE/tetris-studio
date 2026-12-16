import type { Volumes } from "../settings/settings";

export type AudioChannel = "music" | "sfx";

export type SfxName =
  | "move"
  | "rotate"
  | "lock"
  | "lineClear"
  | "tetris"
  | "tspin"
  | "hold"
  | "levelUp"
  | "gameOver";

/**
 * Pluggable sink so the mixer can be unit-tested without the Web Audio API. The
 * browser implementation wraps `AudioContext`; tests use a recording fake.
 */
export interface AudioSink {
  playSample(name: string, gain: number): void;
  setMusicGain(gain: number): void;
  startMusic(track: string): void;
  stopMusic(): void;
}

/**
 * Mixer with master/music/sfx channels. Effective gain is master*channel, and a
 * global mute forces gain to 0 without losing the configured levels.
 */
export class AudioBus {
  private muted = false;
  private currentTrack: string | null = null;

  constructor(
    private readonly sink: AudioSink,
    private volumes: Volumes,
  ) {}

  setVolumes(v: Volumes): void {
    this.volumes = v;
    this.sink.setMusicGain(this.effectiveGain("music"));
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.sink.setMusicGain(this.effectiveGain("music"));
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** master*channel, or 0 when muted. */
  effectiveGain(channel: AudioChannel): number {
    if (this.muted) return 0;
    return this.volumes.master * this.volumes[channel];
  }

  playSfx(name: SfxName): void {
    const gain = this.effectiveGain("sfx");
    if (gain <= 0) return;
    this.sink.playSample(name, gain);
  }

  playMusic(track: string): void {
    this.currentTrack = track;
    this.sink.startMusic(track);
    this.sink.setMusicGain(this.effectiveGain("music"));
  }

  stopMusic(): void {
    this.currentTrack = null;
    this.sink.stopMusic();
  }

  nowPlaying(): string | null {
    return this.currentTrack;
  }
}

/** A no-op sink for SSR/tests/headless contexts. */
export class NullAudioSink implements AudioSink {
  playSample(): void {}
  setMusicGain(): void {}
  startMusic(): void {}
  stopMusic(): void {}
}
