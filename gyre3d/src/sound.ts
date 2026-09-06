/** Optional arena audio starts only after the viewer explicitly enables sound. */
export class ArenaSound {
	private context: AudioContext | null = null;
	private bed: AudioBufferSourceNode | null = null;
	get enabled() { return this.context !== null; }
	async toggle() {
		if (this.context) { await this.context.close(); this.context = null; this.bed = null; return; }
		const context = new AudioContext(); this.context = context;
		await context.resume();
		const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
		const data = buffer.getChannelData(0); let state = 1729;
		for (let i = 0; i < data.length; i++) { state = (state * 1664525 + 1013904223) >>> 0; data[i] = state / 2147483648 - 1; }
		const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
		const filter = context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 450;
		const gain = context.createGain(); gain.gain.value = 0.035;
		source.connect(filter).connect(gain).connect(context.destination); source.start(); this.bed = source;
	}
	score() {
		const context = this.context; if (!context) return;
		for (const [i, frequency] of [392, 523.25, 659.25].entries()) {
			const tone = context.createOscillator(), gain = context.createGain(); tone.frequency.value = frequency;
			const start = context.currentTime + i * 0.09;
			gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(0.045, start + 0.025); gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
			tone.connect(gain).connect(context.destination); tone.start(start); tone.stop(start + 0.5);
		}
	}
}
