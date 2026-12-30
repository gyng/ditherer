# 172. Check the algorithm before choosing a renderer

On the starter CGA video, two implementations of Floyd-Steinberg can disagree
over whole patches. A comparison against WASM alone cannot tell which one is
wrong. Comparing only with the source would also reward omitting the effect.

1. Review the CPU and GPU scans independently. Check the declared kernel,
   scan order, working color space, matching distance, transfer of signed
   error, legal palette and transparency on small inputs. Audit the other
   dithers against their respective methods. Add failing tests for real defects.
2. For a parallel scan that can rearrange dots, check the invariants of
   diffusion and the resulting texture. Keep strict tests for exact passes,
   history and downstream operations that amplify differences. Preserve a
   repeatable original scan for stills, saved work and exports.
3. Keep the existing timing requirement, warm-up and bounded background
   checks. Do not force a GPU win. Report the actual choice with the frame
   using [the timing explanations](171-renderer-timing-reasons.md).
4. Compare the same frames on the bundled video, saturated fields, gradients,
   noise, cuts, narrow odd sizes and mixed chains. Exercise real hardware
   where available, Firefox and Chromium. Check the library, browser controls,
   package compatibility, speed and production build before release.
5. The fallback review found that Riemersma returned its input with a JS
   timing when WASM was off or still loading. Run the full curve in JS in
   those cases and test with known signals and custom palettes. Permit
   WebGPU trials against either scan and keep separate timing decisions
   when the reference renderer changes.
