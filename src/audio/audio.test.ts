import { describe, expect, it } from "vitest";
import { AudioBus, type AudioSink } from "./audio";

class FakeSink implements AudioSink {
  samples: Array<{ name: string; gain: number }> = [];
  musicGain = -1;
  track: string | null = null;
  playSample(name: string, gain: number): void {
    this.samples.push({ name, gain });
  }
  setMusicGain(gain: number): void {
    this.musicGain = gain;
  }
  startMusic(track: string): void {
    this.track = track;
  }
  stopMusic(): void {
    this.track = null;
  }
}

describe("AudioBus", () => {
  it("computes effective gain as master*channel", () => {
    const bus = new AudioBus(new FakeSink(), { master: 0.5, music: 0.4, sfx: 0.8 });
    expect(bus.effectiveGain("sfx")).toBeCloseTo(0.4);
    expect(bus.effectiveGain("music")).toBeCloseTo(0.2);
  });

  it("mute forces gain to zero and suppresses sfx", () => {
    const sink = new FakeSink();
    const bus = new AudioBus(sink, { master: 1, music: 1, sfx: 1 });
    bus.setMuted(true);
    expect(bus.effectiveGain("sfx")).toBe(0);
    bus.playSfx("lock");
    expect(sink.samples).toHaveLength(0);
    expect(sink.musicGain).toBe(0);
  });

  it("plays sfx with the current effective gain", () => {
    const sink = new FakeSink();
    const bus = new AudioBus(sink, { master: 1, music: 1, sfx: 0.5 });
    bus.playSfx("tetris");
    expect(sink.samples).toEqual([{ name: "tetris", gain: 0.5 }]);
  });

  it("tracks the currently playing music", () => {
    const sink = new FakeSink();
    const bus = new AudioBus(sink, { master: 1, music: 1, sfx: 1 });
    bus.playMusic("theme-a");
    expect(bus.nowPlaying()).toBe("theme-a");
    expect(sink.track).toBe("theme-a");
    bus.stopMusic();
    expect(bus.nowPlaying()).toBeNull();
    expect(sink.track).toBeNull();
  });
});
