export const PROFILES = [
  { name: 'low', ratio: 1, pixels: 1_000_000, shadows: false, shadowSize: 1024, pebbles: 260, activeRocks: 4, dust: 0 },
  { name: 'balanced', ratio: 1.25, pixels: 1_800_000, shadows: true, shadowSize: 1024, pebbles: 650, activeRocks: 12, dust: 32 },
  { name: 'high', ratio: 2, pixels: 3_200_000, shadows: true, shadowSize: 2048, pebbles: 950, activeRocks: 20, dust: 56 }
];
export function pixelRatioFor(profile, width, height, dpr, scale = 1) {
  // Scale the actual drawing buffer even when devicePixelRatio is the limiting factor.
  return Math.min(dpr, profile.ratio, Math.sqrt(profile.pixels / Math.max(1, width * height))) * scale;
}

function sameCadence(a, b) {
  return a > 0 && b > 0 && Math.abs(a - b) <= 1.25;
}

// Feed disjoint two-second windows from active, visible rendering only.
// Slow windows degrade quickly. Raising quality needs sustained smooth output.
export class QualityBudget {
  constructor() { this.setMode('auto'); }
  setMode(mode) {
    this.tier = mode === 'low' ? 0 : mode === 'high' ? 2 : 1;
    this.scale = 1;
    this.slow = this.smooth = this.cooldown = 0;
    this.lastCadence = this.heldCadence = 0;
    this.trial = null;
  }
  observe(milliseconds) {
    if (!milliseconds.length) return false;
    const samples = [...milliseconds].sort((a, b) => a - b);
    const average = samples.reduce((a, b) => a + b, 0) / samples.length;
    const p90 = samples[Math.floor(samples.length * .9)];
    const slow = average > 21 || p90 > 26;
    // A regular 30–45 Hz presentation cadence can also occur on a fast GPU.
    // Missed frames, sustained jitter and slower devices keep the normal fallback.
    const median = samples[Math.floor(samples.length * .5)];
    const spread = samples[Math.floor(samples.length * .95)] - samples[Math.floor(samples.length * .05)];
    const cadence = slow && median >= 21 && median <= 34 && spread <= 2.5 && Math.abs(average - median) <= 1.5 ? median : 0;
    const regular = sameCadence(this.lastCadence, cadence);
    this.lastCadence = cadence;
    this.cooldown = Math.max(0, this.cooldown - 1);
    if (this.trial && sameCadence(this.trial.cadence, cadence)) {
      // The smaller buffer did not improve frame times. Keep the original
      // resolution at this cadence until performance changes.
      this.scale = this.trial.scale;
      this.heldCadence = this.trial.cadence;
      this.trial = null;
      this.slow = this.smooth = 0;
      return true;
    }
    // One noisy window just after resizing cannot establish a lasting gain.
    if (this.trial && --this.trial.remaining === 0) this.trial = null;
    if (sameCadence(this.heldCadence, cadence)) {
      this.slow = this.smooth = 0;
      return false;
    }
    this.slow = slow ? this.slow + 1 : 0;
    this.smooth = !slow && average < 18.2 && p90 < 20 ? this.smooth + 1 : 0;
    if (this.slow >= 2) {
      this.slow = this.smooth = 0; this.cooldown = 30;
      this.heldCadence = 0;
      // Change only resolution first. A full tier switch also changes shadows
      // and geometry, so a trial should not force shader recompilation.
      if (regular && this.scale > .5) {
        this.trial = { cadence, scale: this.scale, remaining: 2 };
        this.scale = Math.max(.5, this.scale - .15);
        return true;
      }
      if (this.tier > 0) { this.tier--; this.scale = 1; return true; }
      if (this.scale > .5) { this.scale = Math.max(.5, this.scale - .15); return true; }
    }
    if (this.smooth >= 6) this.heldCadence = 0;
    if (!this.cooldown && this.smooth >= 6 && (this.scale < 1 || this.tier < 2)) {
      // Restore resolution before re-enabling shadows and finer geometry.
      if (this.scale < 1) this.scale = Math.min(1, this.scale + .125);
      else this.tier++;
      this.smooth = 0; return true;
    }
    return false;
  }
}
