# 178. Printed maps, real inks and reference looks

Improve the halftone filters and add looks and palettes that follow printed and
painted originals. Saved looks keep their picture: every new setting starts at
what the filter did before, and `pickerDefaults.ts` gives new picks the better
values.

## Halftones

- **CMYK halftone** gets dot shapes, measured inks with their overprints, dot
  gain, black generation, one-ink printing and plates that slip.
- A shape is a spot function. `spotCurve` ranks its values once, so that each
  shape covers the share of paper that the tone asks for. WebGL and WebGPU read
  the same curve.
- Inks mix as Neugebauer primaries. Solids and overprints follow the aims of
  ISO 12647-2 (coated) and 12647-3 (newsprint), from Lab to sRGB, as shares of
  the paper.
- **Halftone Line** can take its tone around each pixel instead of each cell.

## New filters

- **Survey Map** takes brightness as height. It works out the land once, in two
  bytes, then draws it. Hachures follow the slope of that land.
- **City Map** cuts a town into blocks, smaller where the picture is bright, and
  floods the dark. Styles: pop, neon, pastel beach, street atlas, early web map.
- **Retro Pattern** gives tones the patterns of the 1920s (fans), 1950s
  (boomerangs), 1960s (op art), 1970s (wallpaper), 1980s (laminate) and 1990s
  (paper cup, arcade carpet).
- **Fine Print** has the grains of plates without a screen.
- **Byzantine Mosaic** lays square stones along the shapes, with gold leaf.
- **Neoplastic Grid** cuts the picture into planes until each is plain.

The colors of maps, art and pigments are chosen to match descriptions of the
originals. They are not measured. Only the process inks follow a standard.

## Sources

- Ordnance Survey: [one-inch maps](https://maps.nls.uk/os/one-inch-engraved-england-wales/info2.html),
  [half-inch layers](https://maps.nls.uk/os/half-inch-layers),
  [coloured editions](https://charlesclosesociety.org/node/136)
- Bartholomew: [layer colouring](https://geo.nls.uk/maps/bartholomew/layers/further_info.html)
- [Swiss relief shading](https://mail.colororacle.org/berniejenny/pdf/2006_JennyHurni_SwissStyleShading.pdf),
  [hachures](https://en.wikipedia.org/wiki/Hachure_map),
  [Tanaka contours](https://www.esri.com/arcgis-blog/products/arcgis-pro/mapping/how-to-make-illuminated-tanaka-contours-in-arcgis-pro),
  [USGS colors](https://pubs.usgs.gov/fs/2001/0042/report.pdf)
- [Admiralty charts](https://en.wikipedia.org/wiki/Admiralty_chart),
  [William Smith's map](https://www.geolsoc.org.uk/smith_map),
  [Sanborn atlases](https://www.loc.gov/collections/sanborn-maps/about-this-collection/),
  [Fisk's meanders](https://publicdomainreview.org/collection/maps-of-the-lower-mississippi-harold-fisk/),
  [Beck's diagram](https://tfl.gov.uk/corporate/about-tfl/culture-and-heritage/art-and-design/harry-becks-tube-map)
- Getty atlases: [photogravure](https://www.getty.edu/conservation/publications_resources/pdf_publications/pdf/atlas_photogravure.pdf),
  [collotype](https://www.getty.edu/conservation/publications_resources/pdf_publications/pdf/atlas_collotype.pdf),
  [halftone](https://www.getty.edu/conservation/publications_resources/pdf_publications/pdf/atlas_halftone.pdf)
- [Chromolithography](https://en.wikibooks.org/wiki/Chromolithography),
  [Byzantine mosaics](https://en.wikipedia.org/wiki/Byzantine_mosaic),
  [Mondrian](https://smarthistory.org/?p=12879),
  [The Great Wave](https://www.metmuseum.org/articles/great-wave),
  [national park posters](https://www.nps.gov/articles/000/50-nifty-finds-39-an-nps-art-factory.htm)
- Pigments: [Lascaux](https://archeologie.culture.gouv.fr/lascaux/en/raw-materials),
  [Egypt](https://brooklynmuseum.org/stories/ancient-egyptian-pigment-color-analysis),
  [the four colors](https://penelope.uchicago.edu/Thayer/E/Roman/Texts/secondary/SMIGRA*/Colores.html),
  [Bayeux wool](https://www.bayeuxmuseum.com/en/the-bayeux-tapestry/discover-the-bayeux-tapestry/tapestry-or-embroidery/)

- Decades: [synthwave](https://en.wikipedia.org/wiki/Synthwave) and
  [Outrun](https://medium.com/@cywjoel/outrun-the-aesthetic-deconstructed-dbd3cd8679b7),
  [the Jazz cup](https://99percentinvisible.org/article/jazz-cups-the-snazzy-paper-tableware-pattern-that-encapsulates-early-90s-design/),
  [rave flyers](https://eyeondesign.aiga.org/what-rave-culture-is-teaching-modern-graphic-designers/),
  [Frutiger Aero](https://en.wikipedia.org/wiki/Frutiger_Aero),
  [autochromes](https://en.wikipedia.org/wiki/Autochrome_Lumi%C3%A8re),
  [boomerang laminate](https://nbm.org/collections-highlight-historic-formica-laminate/),
  [Cassandre's Normandie](https://collections.vam.ac.uk/item/O1405126/normandie-poster-cassandre),
  [vibrating posters](https://www.cooperhewitt.org/2013/01/29/good-vibrations/),
  [supergraphics](https://en.wikipedia.org/wiki/Supergraphics) and
  [grainy gradients](https://www.kittl.com/blogs/grainy-blur-effect-stl/).
  The other palettes of these decades are drawn from memory of the style.

## Checks

`src/gl-smoke/contracts/knownPrint.ts` checks the ink that each dot shape puts
down, the standard red overprint, dot gain, edges in Halftone Line, tones in
Fine Print, and the light and slopes of the maps. New variants are in the
WebGPU parity cases.
