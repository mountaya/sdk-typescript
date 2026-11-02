/**
 * The credit a Mountaya-tiled map carries.
 *
 * One constant, in the entry that owns how a map LOOKS: the renderer reads it, so it sits on
 * the renderer's side of every boundary, and a consumer composing their own style reaches it
 * without taking the studio's stores and schemas to get one string.
 */

/**
 * BASEMAP_ATTRIBUTION is the credit shown when nothing else carries one.
 *
 * Terrain variant tiles have no `attribution` field, so a map showing only a base map would
 * otherwise credit nobody, and an empty attribution control is the one state the licences
 * do not allow. HTML, so the renderer turns it into a real link.
 *
 * The `&copy;` entity is load-bearing and must not be "simplified" to a literal ©. Every
 * Mountaya-owned tile source carries this exact string from the tile API, and the renderer's
 * attribution control removes duplicates by comparing the strings it was handed, before any
 * of them is parsed as HTML. Two spellings of one credit are two different strings there, and
 * both survive: the control reads "© Mountaya | © Mountaya". Pinned byte-for-byte to the
 * credit the tile API writes on every Mountaya source.
 */
export const BASEMAP_ATTRIBUTION =
  '<a href="https://mountaya.com/" target="_blank">&copy; Mountaya</a>';
