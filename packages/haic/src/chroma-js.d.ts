/**
 * Minimal type declarations for the `chroma-js` module used by reactive color gradients.
 */
declare module 'chroma-js' {
  /**
   * Color instance returned by a `chroma-js` scale evaluation.
   */
  export interface ChromaColor {
    /**
     * Return the color as an `[red, green, blue]` tuple (`0..255`).
     */
    rgb(): [number, number, number];
  }

  /**
   * Interpolated color scale callable with a normalized position in `[0, 1]`.
   */
  export interface ChromaScale {
    /**
     * Evaluate the scale at a normalized position.
     *
     * @param position - Normalized position in `[0, 1]`.
     */
    (position: number): ChromaColor;

    /**
     * Set the interpolation color space mode (e.g. `'lab'`, `'rgb'`, `'lch'`).
     *
     * @param colorMode - Interpolation color space name.
     */
    mode(colorMode: string): ChromaScale;
  }

  /**
   * `chroma-js` namespace providing color scale construction.
   */
  const chroma: {
    /**
     * Create a color scale from an array of CSS color names or hex strings.
     *
     * @param colors - Ordered list of color stops.
     */
    scale(colors: string[]): ChromaScale;
  };

  export default chroma;
}
