/**
 * The final look pass. Tone mapping alone leaves an image that is correct and
 * lifeless: television has a grade on it. This runs after OutputPass, so it
 * works in display space, and applies -- in the order a colourist would -- a
 * lift/gamma-style shadow tint and highlight warmth, a saturation and contrast
 * trim about a luma pivot, a broadcast-lens vignette, a whisper of lateral
 * chromatic aberration at the frame edge, and sensor grain.
 *
 * `uTime` only drives the grain, so freezing it (a paused broadcast, a
 * screenshot in the browser tests) yields a byte-identical frame.
 */
import { Vector2 } from "three";

export const GradeShader = {
	name: "GyreGradeShader",
	uniforms: {
		tDiffuse: { value: null },
		uTime: { value: 0 },
		/** Frame aspect, so the vignette stays circular rather than stretching with the window. */
		uAspect: { value: 1 },
		/** 0 = ungraded passthrough; the render tiers dial the whole look down together. */
		uAmount: { value: 1 },
		uShadowTint: { value: new Vector2(0.02, 0.055) },
		uContrast: { value: 1.055 },
		uSaturation: { value: 1.09 },
		uVignette: { value: 0.42 },
		uAberration: { value: 0.0016 },
		uGrain: { value: 0.028 },
	},
	vertexShader: /* glsl */`
		varying vec2 vUv;
		void main() {
			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
		}
	`,
	fragmentShader: /* glsl */`
		uniform sampler2D tDiffuse;
		uniform float uTime, uAspect, uAmount, uContrast, uSaturation, uVignette, uAberration, uGrain;
		uniform vec2 uShadowTint;
		varying vec2 vUv;

		const vec3 LUMA = vec3( 0.2126, 0.7152, 0.0722 );

		float noise( vec2 p ) {
			return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453123 );
		}

		void main() {
			vec2 centered = vUv - 0.5;
			centered.x *= uAspect;
			float radius = length( centered ) * 1.41421356;

			// Real glass splits the channels harder toward the edge of the image.
			float split = uAberration * uAmount * radius * radius;
			vec2 direction = ( vUv - 0.5 ) * split;
			vec4 color = vec4(
				texture2D( tDiffuse, vUv - direction ).r,
				texture2D( tDiffuse, vUv ).g,
				texture2D( tDiffuse, vUv + direction ).b,
				1.0
			);
			color.a = texture2D( tDiffuse, vUv ).a;

			vec3 graded = color.rgb;
			// Cool the shadows toward the arena's slate, warm the highlights toward the lamps.
			float shadow = 1.0 - smoothstep( 0.0, 0.55, dot( graded, LUMA ) );
			graded += vec3( -uShadowTint.x, uShadowTint.x * 0.25, uShadowTint.y ) * shadow;
			float highlight = smoothstep( 0.62, 1.0, dot( graded, LUMA ) );
			graded += vec3( 0.035, 0.017, -0.012 ) * highlight;

			// Contrast about a mid pivot rather than about black, which would crush.
			graded = ( graded - 0.5 ) * uContrast + 0.5;
			graded = mix( vec3( dot( graded, LUMA ) ), graded, uSaturation );

			float falloff = smoothstep( 1.05, 0.28, radius );
			graded *= mix( 1.0, mix( 1.0 - uVignette, 1.0, falloff ), uAmount );

			// Grain rides the midtones: clean blacks, clean speculars, texture between.
			float luma = dot( graded, LUMA );
			float texture = ( noise( vUv * 1024.0 + fract( uTime ) * 91.7 ) - 0.5 );
			graded += texture * uGrain * uAmount * ( 1.0 - abs( luma * 2.0 - 1.0 ) );

			gl_FragColor = vec4( mix( color.rgb, graded, uAmount ), color.a );
		}
	`,
};
