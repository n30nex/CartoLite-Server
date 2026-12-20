# CartoLite Server artwork

Cobalt ridges, islands and a curved horizon tie the Worldwide views together. The amber points echo a radio beacon. All four scenes are illustrations. Use the [README screenshots](../README.md#read-live-activity) to show how the app displays traffic.

![CartoLite Server with a radio tower above a chain of islands at night](../web/public/cartolite-cover.jpg)

The [cover](../web/public/cartolite-cover.jpg) is a 1280 × 640 JPEG for the README and link previews. Self-hosted instances use the local path `/cartolite-cover.jpg`. A preview service that requires an absolute URL may omit the image.

## View picker

**Map**

![A dotted arc crosses a luminous island bay](../web/src/assets/signal-sky-map.jpg)

**Netgraph**

![Violet and cyan nodes surround a golden relay above Earth](../web/src/assets/signal-sky-netgraph.jpg)

**Terminal**

![A pixel radio tower sends an amber signal across a moonlit inlet](../web/src/assets/signal-sky-terminal.jpg)

These 960 × 320 JPEGs appear when the view picker opens. The current view selects one image. Keep the main subject near the middle and the Terminal beacon near the upper fifth so the crop works in shallow menus. Short screens and forced colours leave the space for controls. The optional Terminal view still follows the server’s page settings.

## Generation notes

The illustrations were created with OpenAI’s built-in image generator. The web exports preserve the original framing. The prompts below describe the source illustrations. Generating again will produce variations.

<details>
<summary>Cover · web/public/cartolite-cover.jpg</summary>

Create a finished, spectacular wide 2:1 landscape editorial cover for CartoLite Server, high end cartographic art direction for a worldwide community mesh radio project. Full bleed. In the left 40% on an uncluttered deep ink navy area, typeset exactly "CartoLite" as a single very large, crisp white bold geometric modern sans-serif word, capital C and L only. On the line directly below in smaller wide-tracked pale cyan capitals set exactly "SERVER". Optically centre the two-line lockup vertically with 8% left padding. No other letters, symbols or numbers anywhere. On the right 60%: a breathtaking original art print of an island archipelago seen from a high coastal headland just after dusk, with sharply layered ultramarine headlands and fine precisely engraved topographic contour lines, sparkling dots of amber lights along the island coasts, and a rich blue ocean. A magnificent planetary blue glow curves across a starry violet sky on the horizon. A prominent slender lattice radio repeater mast in silhouette on a high cliff at right with a tiny warm amber beacon sends two very delicate shallow dotted cyan and gold signal arcs between the nearby islands' beacons. Make this a sophisticated contemporary screenprinted travel poster with exquisite luminous ink detail, subtle grain, calm negative space and palpable sense of distance, intentional clear shapes at thumbnail size. Drama of a wide world embracing radio. Blend left and right in one uninterrupted composition. No flags, no badge, no UI, no map pins, no additional text or watermark. Keep lettering and the mast inside the middle 80% of the canvas. Wide 2:1 layout.

</details>

<details>
<summary>Map · web/src/assets/signal-sky-map.jpg</summary>

A single beautifully finished extra-wide 3:1 panoramic illustration for the header of a very small mesh radio application menu. Landscape aspect ratio exactly 3:1, full bleed, art right to all four edges, no frame. Must read clearly at a mere 270 by 80 pixels. Keep main features in the central horizontal band between 27% and 73% of image height for a shallow crop, strong silhouette with an instant focal point and a clean composition. A calm deep midnight navy atmosphere offset by crisp, glowing colour. Absolutely NO words, letters, numerals, logos, legends, captions, map pins, mockups, user interfaces, people, or watermark. Subject: MAP. A high oblique atlas model of a stunning island archipelago at night. A vivid turquoise horseshoe bay cut into a cobalt coastline, surrounded by several razor-sharp rocky islands receding towards one cape with a tiny warm lighthouse. Fine pale cyan engraved topographic contour lines precisely follow the slopes of deep indigo crags. Two small coastal villages are marked by delicate clusters of warm amber lights and one graceful dotted golden arc between two nearby headlands. Contemporary richly screenprinted exploration poster. Clean-edged shapes, deep shadows, luminous blue highlights, crafted tactile detail. Fill frame with land and water. No sky or horizon.

</details>

<details>
<summary>Netgraph · web/src/assets/signal-sky-netgraph.jpg</summary>

A single beautifully finished extra-wide 3:1 panoramic illustration for the header of a very small mesh radio application menu. Landscape aspect ratio exactly 3:1, full bleed, art right to all four edges, no frame. Must read clearly at a mere 270 by 80 pixels. Keep main features in the central horizontal band between 27% and 73% of image height for a shallow crop, strong silhouette with an instant focal point and a clean composition. A calm deep midnight navy atmosphere offset by crisp, glowing colour. Absolutely NO words, letters, numerals, logos, legends, captions, map pins, mockups, user interfaces, people, or watermark. Subject: NETGRAPH. An elegant three-dimensional mobile sculpture of a radio mesh, like a small constellation made real. Against a near-black midnight-blue sky, two asymmetric suspended clusters of luminous violet and electric cyan glass beads joined in sparse angular triangles by exquisite fine shining taut straight threads of light, left and right, meeting at a single prominent brilliant gold glowing sphere slightly left of centre. A thin orbital ripple surrounds the gold sphere. Vary scale and depth, fewer than 18 clearly separated beads in total, generous dark space between links. Along the low bottom edge a very subtle sliver of the curved blue planet at night with tiny golden city lights. Rich, cinematic, exquisitely refined 3D editorial illustration. The bright sculptural graph fills the width, extremely crisp spherical points and connecting lines, minimal bloom, no tangles, no lines with loose ends.

</details>

<details>
<summary>Terminal · web/src/assets/signal-sky-terminal.jpg</summary>

A single beautifully finished extra-wide 3:1 panoramic illustration for the header of a very small mesh radio application menu. Landscape aspect ratio exactly 3:1, full bleed, art right to all four edges, no frame. Must read clearly at a mere 270 by 80 pixels. Keep main features in the central horizontal band between 27% and 73% of image height for a shallow crop, strong silhouette with an instant focal point and a clean composition. A calm deep midnight navy atmosphere offset by crisp, glowing colour. Absolutely NO words, letters, numerals, logos, legends, captions, map pins, mockups, user interfaces, people, or watermark. Subject: TERMINAL. Exquisite authentic late 1980s BBS terminal pixel art. One silhouette of a tall, beautifully legible lattice radio tower on an island hill just right of centre with an amber tip beacon and three concentric golden radio arcs each side. Distant layered mountain islands with a tiny city across an inlet, banded reflections on water, a pixel crescent moon at left. Everything built of chunky visibly stepped electric cyan, royal blue and violet phosphor pixels on pitch black, deliberate dithering with dots and block shade patterns as though printed on a DOS textmode ANSI graphics display. Subtle CRT scan lines in shadows, sparse amber lights. Nostalgic, graphic, instantly readable. No hardware frame, no smooth 3D render, no type.

</details>
