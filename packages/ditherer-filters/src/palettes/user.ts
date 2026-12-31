import { ARCHIVED_THEMES } from "./archived";
import { COLOR_ARRAY, COLOR_DISTANCE_ALGORITHM } from "../constants/controlTypes";
import type { PaletteDefinition } from "./types";

import { rgba, colorDistance, wasmNearestLabPrecomputed } from "../utils/index";
import { LAB_NEAREST } from "../constants/color";

// https://en.wikipedia.org/wiki/List_of_8-bit_computer_hardware_palettes
// https://en.wikipedia.org/wiki/Color_Graphics_Adapter

const cga = {
  BLACK: rgba(0, 0, 0, 255), // 0 black
  BLUE: rgba(0, 0, 170, 255), // 1 blue
  GREEN: rgba(0, 170, 0, 255), // 2 green
  CYAN: rgba(0, 170, 170, 255), // 3 cyan
  RED: rgba(170, 0, 0, 255), // 4 red
  MAGENTA: rgba(170, 0, 170, 255), // 5 magenta
  BROWN: rgba(170, 85, 0, 255), // 6 brown: the monitor halved its green
  WHITE: rgba(170, 170, 170, 255), // 7 white
  BBLACK: rgba(85, 85, 85, 255), // 8 bright black
  BBLUE: rgba(85, 85, 255, 255), // 9 bright blue
  BGREEN: rgba(85, 255, 85, 255), // 10 bright green
  BCYAN: rgba(85, 255, 255, 255), // 11 bright cyan
  BRED: rgba(255, 85, 85, 255), // 12 bright red
  BMAGENTA: rgba(255, 85, 255, 255), // 13 bright magenta
  BYELLOW: rgba(255, 255, 85, 255), // 14 bright yellow
  BWHITE: rgba(255, 255, 255, 255), // 15 bright white
};

// Wplace palettes by Conobi — https://gist.github.com/Conobi/7ecc872804ff13a7c8e4067e3fdd8770
const wplaceSimple = [
  rgba(0, 0, 0, 255),
  rgba(60, 60, 60, 255),
  rgba(120, 120, 120, 255),
  rgba(210, 210, 210, 255),
  rgba(255, 255, 255, 255),
  rgba(96, 0, 24, 255),
  rgba(237, 28, 36, 255),
  rgba(255, 127, 39, 255),
  rgba(246, 170, 9, 255),
  rgba(249, 221, 59, 255),
  rgba(255, 250, 188, 255),
  rgba(14, 185, 104, 255),
  rgba(19, 230, 123, 255),
  rgba(135, 255, 94, 255),
  rgba(12, 129, 110, 255),
  rgba(16, 174, 166, 255),
  rgba(19, 225, 190, 255),
  rgba(96, 247, 242, 255),
  rgba(40, 80, 158, 255),
  rgba(64, 147, 228, 255),
  rgba(107, 80, 246, 255),
  rgba(153, 177, 251, 255),
  rgba(120, 12, 153, 255),
  rgba(170, 56, 185, 255),
  rgba(224, 159, 249, 255),
  rgba(203, 0, 122, 255),
  rgba(236, 31, 128, 255),
  rgba(243, 141, 169, 255),
  rgba(104, 70, 52, 255),
  rgba(149, 104, 42, 255),
  rgba(248, 178, 119, 255),
];

export const THEMES: Record<string, number[][]> = {
  CMYK: [
    rgba(0, 255, 255, 255), // cyan
    rgba(255, 0, 255, 255), // magenta
    rgba(255, 255, 0, 255), // yellow
    rgba(0, 0, 0, 255), // black
    rgba(255, 255, 255, 255),
  ],
  EGA_MODE4_PALETTE1_LOW: [cga.BLACK, cga.WHITE, cga.MAGENTA, cga.CYAN],
  EGA_MODE4_PALETTE1_HIGH: [
    rgba(0, 0, 0, 255),
    rgba(85, 255, 255, 255),
    rgba(255, 85, 255, 255),
    rgba(255, 255, 255, 255),
  ],
  EGA_MODE4_PALETTE2_LOW: [cga.BLACK, cga.GREEN, cga.RED, cga.BROWN],
  EGA_MODE4_PALETTE2_HIGH: [cga.BLACK, cga.BGREEN, cga.BRED, cga.BYELLOW],
  EGA_MODE5_PALETTE3_LOW: [
    rgba(0, 0, 0, 255),
    rgba(0, 170, 170, 255),
    rgba(170, 0, 0, 255),
    rgba(170, 170, 170, 255),
  ],
  EGA_MODE5_PALETTE3_HIGH: [cga.BLACK, cga.BCYAN, cga.BRED, cga.BWHITE],
  CGA: [
    cga.BLACK,
    cga.BLUE,
    cga.GREEN,
    cga.CYAN,
    cga.RED,
    cga.MAGENTA,
    cga.BROWN,
    cga.WHITE,
    cga.BBLACK,
    cga.BBLUE,
    cga.BGREEN,
    cga.BCYAN,
    cga.BRED,
    cga.BMAGENTA,
    cga.BYELLOW,
    cga.BWHITE,
  ],
  // https://upload.wikimedia.org/wikipedia/commons/1/14/CGA-NTSC-colors.png
  CGA_NTSC: [
    rgba(0, 0, 0, 255), // black
    rgba(0, 14, 163, 255), // blue
    rgba(0, 119, 23, 255), // green
    rgba(0, 156, 118, 255), // cyan
    rgba(111, 7, 31, 255), // red
    rgba(130, 34, 168, 255), // magenta
    rgba(117, 143, 26, 255), // yellow
    rgba(162, 162, 162, 255), // white
    rgba(73, 73, 73, 255), // bblack
    rgba(109, 92, 253, 255), // bblue
    rgba(94, 210, 75, 255), // bgreen
    rgba(105, 250, 209, 255), // bcyan
    rgba(204, 80, 116, 255), // bred
    rgba(224, 117, 254, 255), // bmagenta
    rgba(210, 237, 79, 255), // byellow
    rgba(255, 255, 255, 255), // bwhite
  ],
  // https://en.wikipedia.org/wiki/List_of_software_palettes#Microsoft_Windows_default_20-color_palette
  CGA_MICROSOFT_256: [
    rgba(0, 0, 0, 255),
    rgba(128, 0, 0, 255),
    rgba(0, 128, 0, 255),
    rgba(128, 128, 0, 255),
    rgba(0, 0, 128, 255),
    rgba(128, 0, 128, 255),
    rgba(0, 128, 128, 255),
    rgba(192, 192, 192, 255),
    rgba(128, 128, 128, 255),
    rgba(255, 0, 0, 255),
    rgba(0, 255, 0, 255),
    rgba(255, 255, 0, 255),
    rgba(0, 0, 255, 255),
    rgba(255, 0, 255, 255),
    rgba(0, 255, 255, 255),
    rgba(255, 255, 255, 255),
    rgba(192, 220, 192, 255),
    rgba(166, 202, 240, 255),
    rgba(255, 251, 240, 255),
    rgba(160, 160, 164, 255),
  ],
  // https://en.wikipedia.org/wiki/File:Commodore64_palette.png
  C64: [
    rgba(0, 0, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(166, 77, 69, 255),
    rgba(88, 192, 199, 255),
    rgba(164, 88, 161, 255),
    rgba(82, 171, 100, 255),
    rgba(77, 71, 152, 255),
    rgba(203, 212, 141, 255),
    rgba(168, 104, 64, 255),
    rgba(113, 84, 28, 255),
    rgba(210, 125, 119, 255),
    rgba(99, 99, 99, 255),
    rgba(138, 138, 138, 255),
    rgba(144, 226, 157, 255),
    rgba(134, 126, 202, 255),
    rgba(174, 173, 174, 255),
  ],
  C64_NTSC: [
    rgba(0, 0, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(255, 52, 24, 255),
    rgba(0, 222, 253, 255),
    rgba(170, 78, 199, 255),
    rgba(95, 185, 89, 255),
    rgba(0, 77, 204, 255),
    rgba(255, 236, 84, 255),
    rgba(255, 90, 30, 255),
    rgba(201, 65, 22, 255),
    rgba(255, 113, 77, 255),
    rgba(96, 96, 96, 255),
    rgba(135, 152, 109, 255),
    rgba(170, 255, 157, 255),
    rgba(35, 136, 250, 255),
    rgba(195, 184, 213, 255),
  ],
  // https://en.wikipedia.org/wiki/File:BbcMicro_palette_color_test_chart.png
  TELETEXT_BBC_MICRO: [
    rgba(0, 0, 0, 255),
    rgba(255, 15, 22, 255),
    rgba(0, 254, 62, 255),
    rgba(0, 30, 250, 255),
    rgba(0, 255, 254, 255),
    rgba(255, 27, 249, 255),
    rgba(255, 254, 64, 255),
    rgba(255, 255, 255, 255),
  ],
  MAC2: [
    rgba(255, 255, 255, 255), // white
    rgba(255, 255, 0, 255), // yellow
    rgba(255, 102, 0, 255), // orange
    rgba(221, 0, 0, 255), // red
    rgba(255, 0, 153, 255), // magenta
    rgba(51, 0, 153, 255), // purple
    rgba(0, 0, 204, 255), // blue
    rgba(0, 153, 255, 255), // cyan
    rgba(0, 170, 0, 255), // green
    rgba(0, 102, 0, 255), // dark green
    rgba(102, 51, 0, 255), // brown
    rgba(153, 102, 51, 255), // tan
    rgba(187, 187, 187, 255), // light grey
    rgba(136, 136, 136, 255), // medium grey
    rgba(68, 68, 68, 255), // dark grey
    rgba(0, 0, 0, 255), // black
  ],
  // https://en.wikipedia.org/wiki/File:AppleII_palette.png
  APPLE2: [
    rgba(0, 0, 0, 255),
    rgba(137, 61, 81, 255),
    rgba(78, 74, 134, 255),
    rgba(239, 96, 235, 255),
    rgba(0, 104, 84, 255),
    rgba(145, 145, 145, 255),
    rgba(0, 167, 237, 255),
    rgba(199, 194, 246, 255),
    rgba(82, 92, 31, 255),
    rgba(244, 125, 51, 255),
    rgba(145, 145, 145, 255),
    rgba(251, 184, 200, 255),
    rgba(0, 199, 63, 255),
    rgba(203, 209, 157, 255),
    rgba(144, 219, 202, 255),
    rgba(255, 255, 255, 255),
  ],
  // https://en.wikipedia.org/wiki/File:MSX_palette.png
  MSX: [
    rgba(0, 0, 0, 0),
    rgba(0, 0, 0, 255),
    rgba(35, 182, 83, 255),
    rgba(103, 206, 129, 255),
    rgba(79, 88, 218, 255),
    rgba(121, 119, 236, 255),
    rgba(191, 94, 83, 255),
    rgba(68, 218, 237, 255),
    rgba(227, 100, 91, 255),
    rgba(255, 135, 125, 255),
    rgba(206, 193, 102, 255),
    rgba(224, 207, 138, 255),
    rgba(41, 160, 74, 255),
    rgba(186, 102, 177, 255),
    rgba(203, 203, 203, 255),
    rgba(255, 255, 255, 255),
  ],
  MSX2_MODE6: [
    rgba(0, 0, 0, 255),
    rgba(255, 38, 23, 255),
    rgba(110, 108, 75, 255),
    rgba(255, 216, 149, 255),
  ],
  // https://en.wikipedia.org/wiki/ZX_Spectrum_graphic_modes#Colour
  ZX_SPECTRUM: [
    rgba(0, 0, 0, 255), // black
    rgba(0, 0, 215, 255), // blue
    rgba(215, 0, 0, 255), // red
    rgba(215, 0, 215, 255), // magenta
    rgba(0, 215, 0, 255), // green
    rgba(0, 215, 215, 255), // cyan
    rgba(215, 215, 0, 255), // yellow
    rgba(215, 215, 215, 255), // white
    rgba(0, 0, 255, 255), // bright blue
    rgba(255, 0, 0, 255), // bright red
    rgba(255, 0, 255, 255), // bright magenta
    rgba(0, 255, 0, 255), // bright green
    rgba(0, 255, 255, 255), // bright cyan
    rgba(255, 255, 0, 255), // bright yellow
    rgba(255, 255, 255, 255), // bright white
  ],
  // https://en.wikipedia.org/wiki/Amstrad_CPC#Graphics (3-level RGB: 0, 128, 255)
  AMSTRAD_CPC: [
    rgba(0, 0, 0, 255),
    rgba(0, 0, 128, 255),
    rgba(0, 0, 255, 255),
    rgba(128, 0, 0, 255),
    rgba(128, 0, 128, 255),
    rgba(128, 0, 255, 255),
    rgba(255, 0, 0, 255),
    rgba(255, 0, 128, 255),
    rgba(255, 0, 255, 255),
    rgba(0, 128, 0, 255),
    rgba(0, 128, 128, 255),
    rgba(0, 128, 255, 255),
    rgba(128, 128, 0, 255),
    rgba(128, 128, 128, 255),
    rgba(128, 128, 255, 255),
    rgba(255, 128, 0, 255),
    rgba(255, 128, 128, 255),
    rgba(255, 128, 255, 255),
    rgba(0, 255, 0, 255),
    rgba(0, 255, 128, 255),
    rgba(0, 255, 255, 255),
    rgba(128, 255, 0, 255),
    rgba(128, 255, 128, 255),
    rgba(128, 255, 255, 255),
    rgba(255, 255, 0, 255),
    rgba(255, 255, 128, 255),
    rgba(255, 255, 255, 255),
  ],
  // https://en.wikipedia.org/wiki/VIC-20#Graphics
  VIC20: [
    rgba(0, 0, 0, 255), // black
    rgba(255, 255, 255, 255), // white
    rgba(182, 31, 33, 255), // red
    rgba(77, 240, 255, 255), // cyan
    rgba(180, 63, 255, 255), // purple
    rgba(68, 226, 55, 255), // green
    rgba(28, 32, 214, 255), // blue
    rgba(243, 243, 135, 255), // yellow
    rgba(202, 113, 44, 255), // orange
    rgba(239, 168, 119, 255), // light orange
    rgba(231, 116, 118, 255), // pink
    rgba(154, 255, 255, 255), // light cyan
    rgba(226, 139, 255, 255), // light purple
    rgba(142, 255, 130, 255), // light green
    rgba(109, 112, 255, 255), // light blue
    rgba(255, 255, 206, 255), // light yellow
  ],
  // https://www.nesdev.org/wiki/PPU_palettes (curated 16 from 2C02 PPU)
  NES: [
    rgba(0, 0, 0, 255),
    rgba(252, 252, 252, 255),
    rgba(248, 248, 248, 255),
    rgba(188, 188, 188, 255),
    rgba(124, 124, 124, 255),
    rgba(164, 228, 252, 255),
    rgba(60, 188, 252, 255),
    rgba(0, 120, 248, 255),
    rgba(0, 0, 252, 255),
    rgba(184, 184, 248, 255),
    rgba(104, 136, 252, 255),
    rgba(0, 88, 248, 255),
    rgba(0, 0, 188, 255),
    rgba(216, 184, 248, 255),
    rgba(152, 120, 248, 255),
    rgba(104, 68, 252, 255),
    rgba(68, 40, 188, 255),
    rgba(248, 184, 248, 255),
    rgba(248, 120, 248, 255),
    rgba(216, 0, 204, 255),
    rgba(148, 0, 132, 255),
    rgba(248, 164, 192, 255),
    rgba(248, 88, 152, 255),
    rgba(228, 0, 88, 255),
    rgba(168, 0, 32, 255),
    rgba(240, 208, 176, 255),
    rgba(248, 120, 88, 255),
    rgba(248, 56, 0, 255),
    rgba(168, 16, 0, 255),
    rgba(252, 224, 168, 255),
    rgba(252, 160, 68, 255),
    rgba(228, 92, 16, 255),
    rgba(136, 20, 0, 255),
    rgba(248, 216, 120, 255),
    rgba(248, 184, 0, 255),
    rgba(172, 124, 0, 255),
    rgba(80, 48, 0, 255),
    rgba(216, 248, 120, 255),
    rgba(184, 248, 24, 255),
    rgba(0, 184, 0, 255),
    rgba(0, 120, 0, 255),
    rgba(184, 248, 184, 255),
    rgba(88, 216, 84, 255),
    rgba(0, 168, 0, 255),
    rgba(0, 104, 0, 255),
    rgba(184, 248, 216, 255),
    rgba(88, 248, 152, 255),
    rgba(0, 168, 68, 255),
    rgba(0, 88, 0, 255),
    rgba(0, 252, 252, 255),
    rgba(0, 232, 216, 255),
    rgba(0, 136, 136, 255),
    rgba(0, 64, 88, 255),
    rgba(248, 216, 248, 255),
    rgba(120, 120, 120, 255),
  ],
  // https://en.wikipedia.org/wiki/Sega_Master_System#Technical_specifications (6-bit RGB)
  SEGA_MASTER_SYSTEM: [
    rgba(0, 0, 0, 255),
    rgba(0, 0, 85, 255),
    rgba(0, 0, 170, 255),
    rgba(0, 0, 255, 255),
    rgba(85, 0, 0, 255),
    rgba(85, 0, 85, 255),
    rgba(85, 0, 170, 255),
    rgba(85, 0, 255, 255),
    rgba(170, 0, 0, 255),
    rgba(170, 0, 85, 255),
    rgba(170, 0, 170, 255),
    rgba(170, 0, 255, 255),
    rgba(255, 0, 0, 255),
    rgba(255, 0, 85, 255),
    rgba(255, 0, 170, 255),
    rgba(255, 0, 255, 255),
    rgba(0, 85, 0, 255),
    rgba(0, 85, 85, 255),
    rgba(0, 85, 170, 255),
    rgba(0, 85, 255, 255),
    rgba(85, 85, 0, 255),
    rgba(85, 85, 85, 255),
    rgba(85, 85, 170, 255),
    rgba(85, 85, 255, 255),
    rgba(170, 85, 0, 255),
    rgba(170, 85, 85, 255),
    rgba(170, 85, 170, 255),
    rgba(170, 85, 255, 255),
    rgba(255, 85, 0, 255),
    rgba(255, 85, 85, 255),
    rgba(255, 85, 170, 255),
    rgba(255, 85, 255, 255),
    rgba(0, 170, 0, 255),
    rgba(0, 170, 85, 255),
    rgba(0, 170, 170, 255),
    rgba(0, 170, 255, 255),
    rgba(85, 170, 0, 255),
    rgba(85, 170, 85, 255),
    rgba(85, 170, 170, 255),
    rgba(85, 170, 255, 255),
    rgba(170, 170, 0, 255),
    rgba(170, 170, 85, 255),
    rgba(170, 170, 170, 255),
    rgba(170, 170, 255, 255),
    rgba(255, 170, 0, 255),
    rgba(255, 170, 85, 255),
    rgba(255, 170, 170, 255),
    rgba(255, 170, 255, 255),
    rgba(0, 255, 0, 255),
    rgba(0, 255, 85, 255),
    rgba(0, 255, 170, 255),
    rgba(0, 255, 255, 255),
    rgba(85, 255, 0, 255),
    rgba(85, 255, 85, 255),
    rgba(85, 255, 170, 255),
    rgba(85, 255, 255, 255),
    rgba(170, 255, 0, 255),
    rgba(170, 255, 85, 255),
    rgba(170, 255, 170, 255),
    rgba(170, 255, 255, 255),
    rgba(255, 255, 0, 255),
    rgba(255, 255, 85, 255),
    rgba(255, 255, 170, 255),
    rgba(255, 255, 255, 255),
  ],
  // https://pico-8.fandom.com/wiki/Palette
  PICO8: [
    rgba(0, 0, 0, 255), // 0 black
    rgba(29, 43, 83, 255), // 1 dark-blue
    rgba(126, 37, 83, 255), // 2 dark-purple
    rgba(0, 135, 81, 255), // 3 dark-green
    rgba(171, 82, 54, 255), // 4 brown
    rgba(95, 87, 79, 255), // 5 dark-grey
    rgba(194, 195, 199, 255), // 6 light-grey
    rgba(255, 241, 232, 255), // 7 white
    rgba(255, 0, 77, 255), // 8 red
    rgba(255, 163, 0, 255), // 9 orange
    rgba(255, 236, 39, 255), // 10 yellow
    rgba(0, 228, 54, 255), // 11 green
    rgba(41, 173, 255, 255), // 12 blue
    rgba(131, 118, 156, 255), // 13 lavender
    rgba(255, 119, 168, 255), // 14 pink
    rgba(255, 204, 170, 255), // 15 peach
  ],
  // https://github.com/nesbox/TIC-80/wiki/palette (Sweetie 16)
  TERRABOUND_1: [
    rgba(6, 6, 6, 255),
    rgba(239, 239, 239, 255),
    rgba(207, 207, 207, 255),
    rgba(142, 158, 129, 255),
    rgba(0, 174, 129, 255),
    rgba(0, 142, 112, 255),
    rgba(93, 127, 105, 255),
    rgba(193, 174, 130, 255),
    rgba(195, 158, 108, 255),
    rgba(154, 119, 91, 255),
    rgba(252, 16, 95, 255),
    rgba(150, 9, 51, 255),
    rgba(228, 206, 62, 255),
    rgba(232, 150, 48, 255),
    rgba(71, 83, 195, 255),
    rgba(53, 37, 37, 255),
  ],
  SEPIA: [
    rgba(8, 8, 0, 255),
    rgba(39, 34, 24, 255),
    rgba(70, 63, 48, 255),
    rgba(101, 93, 72, 255),
    rgba(132, 122, 96, 255),
    rgba(163, 152, 120, 255),
    rgba(194, 182, 145, 255),
    rgba(225, 211, 169, 255),
  ],
  GAMEBOY: [
    rgba(155, 188, 15, 255),
    rgba(139, 172, 15, 255),
    rgba(48, 98, 48, 255),
    rgba(15, 56, 15, 255),
  ],
  // https://en.wikipedia.org/wiki/Game_Boy_Pocket
  GAMEBOY_POCKET: [
    rgba(196, 207, 161, 255),
    rgba(139, 149, 109, 255),
    rgba(77, 83, 60, 255),
    rgba(31, 31, 31, 255),
  ],
  // https://en.wikipedia.org/wiki/Game_Boy_Color (boot ROM default palette)
  GAMEBOY_COLOR: [
    rgba(255, 255, 255, 255),
    rgba(255, 132, 0, 255),
    rgba(0, 100, 190, 255),
    rgba(123, 182, 97, 255),
    rgba(155, 0, 0, 255),
    rgba(0, 0, 0, 255),
  ],
  // https://en.wikipedia.org/wiki/Game_Boy_Advance (curated representative)
  // https://en.wikipedia.org/wiki/Super_Nintendo_Entertainment_System (curated representative)
  SNES: [
    rgba(0, 0, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(188, 0, 0, 255),
    rgba(0, 112, 224, 255),
    rgba(0, 168, 0, 255),
    rgba(240, 208, 0, 255),
    rgba(120, 56, 184, 255),
    rgba(248, 128, 0, 255),
    rgba(0, 200, 200, 255),
    rgba(160, 82, 45, 255),
    rgba(248, 168, 184, 255),
    rgba(184, 184, 184, 255),
    rgba(104, 104, 104, 255),
    rgba(0, 80, 0, 255),
    rgba(168, 136, 64, 255),
    rgba(232, 224, 208, 255),
  ],
  // https://steamcommunity.com/sharedfiles/filedetails/?id=572608400
  FALLWELL_GREENBOY: [
    rgba(50, 59, 41, 255),
    rgba(109, 127, 87, 255),
    rgba(98, 114, 79, 255),
    rgba(156, 173, 136, 255),
  ],
  FALLWELL: [
    rgba(249, 249, 249, 255),
    rgba(247, 0, 22, 255),
    rgba(21, 127, 246, 255),
    rgba(0, 0, 0, 255),
  ],
  FALLWELL_NIKAIDO: [
    rgba(254, 254, 254, 255),
    rgba(252, 146, 33, 255),
    rgba(21, 127, 252, 255),
    rgba(26, 26, 13, 255),
  ],
  FALLWELL_FURIOUS: [
    rgba(34, 31, 58, 255),
    rgba(43, 224, 184, 255),
    rgba(240, 39, 232, 255),
    rgba(236, 153, 61, 255),
  ],
  FALLWELL_RGB: [
    rgba(91, 228, 126, 255),
    rgba(220, 0, 52, 255),
    rgba(2, 3, 109, 255),
    rgba(25, 45, 155, 255),
  ],
  FALLWELL_ZENNYAN: [
    rgba(254, 254, 254, 255),
    rgba(21, 127, 252, 255),
    rgba(232, 11, 195, 255),
    rgba(87, 182, 62, 255),
  ],
  // Game-inspired aesthetic palettes (named by visual character, not title)
  ICY_MOUNTAIN: [
    rgba(30, 20, 60, 255), // deep navy
    rgba(76, 120, 180, 255), // icy blue
    rgba(148, 200, 230, 255), // pale blue
    rgba(240, 245, 255, 255), // snow white
    rgba(220, 180, 160, 255), // warm skin
    rgba(200, 100, 120, 255), // rose
    rgba(90, 60, 80, 255), // dark berry
    rgba(180, 170, 80, 255), // golden
  ],
  ONE_BIT: [
    rgba(0, 0, 0, 255),
    rgba(255, 254, 244, 255), // warm white
  ],
  NEON_DUSK: [
    rgba(10, 8, 30, 255), // near-black
    rgba(25, 20, 60, 255), // deep navy
    rgba(60, 30, 90, 255), // muted purple
    rgba(130, 50, 100, 255), // plum
    rgba(200, 60, 120, 255), // magenta-pink
    rgba(255, 100, 80, 255), // warm salmon
    rgba(255, 160, 100, 255), // peach
    rgba(255, 220, 150, 255), // light gold
    rgba(0, 200, 200, 255), // vivid cyan
    rgba(80, 230, 200, 255), // mint
    rgba(60, 100, 160, 255), // steel blue
    rgba(120, 180, 220, 255), // sky
  ],
  RETRO_KNIGHT: [
    rgba(0, 0, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(30, 60, 150, 255), // deep blue
    rgba(70, 130, 255, 255), // bright blue
    rgba(160, 210, 255, 255), // pale blue
    rgba(200, 170, 50, 255), // warm gold
    rgba(255, 220, 80, 255), // bright gold
    rgba(200, 60, 40, 255), // warm red
    rgba(0, 160, 80, 255), // emerald
    rgba(120, 200, 80, 255), // lime
    rgba(160, 80, 40, 255), // brown
    rgba(240, 180, 130, 255), // peach
    rgba(100, 60, 120, 255), // purple
    rgba(180, 100, 200, 255), // lavender
    rgba(80, 80, 80, 255), // dark gray
    rgba(180, 180, 180, 255), // light gray
  ],
  NEON_VIOLENCE: [
    rgba(0, 0, 0, 255), // black
    rgba(255, 255, 255, 255), // white
    rgba(255, 20, 147, 255), // hot neon pink
    rgba(0, 255, 255, 255), // electric cyan
    rgba(120, 0, 200, 255), // deep purple
    rgba(180, 10, 10, 255), // blood red
    rgba(255, 240, 0, 255), // yellow
    rgba(0, 180, 160, 255), // teal
  ],
  BAR_11_HALL_B: [
    rgba(0, 0, 0, 255),
    rgba(2, 0, 24, 255),
    rgba(39, 8, 52, 255),
    rgba(63, 1, 71, 255),
    rgba(109, 7, 74, 255),
    rgba(160, 16, 73, 255),
    rgba(167, 96, 130, 255),
    rgba(187, 18, 75, 255),
    rgba(202, 93, 108, 255),
    rgba(206, 19, 76, 255),
    rgba(243, 169, 141, 255),
    rgba(250, 58, 80, 255),
    rgba(253, 21, 102, 255),
    rgba(254, 180, 182, 255),
    rgba(254, 238, 182, 255),
    rgba(255, 255, 255, 255),
  ],
  PC98_DEIMOS: [
    rgba(0, 0, 0, 255),
    rgba(0, 102, 119, 255),
    rgba(68, 34, 153, 255),
    rgba(85, 102, 102, 255),
    rgba(102, 68, 187, 255),
    rgba(119, 136, 136, 255),
    rgba(153, 119, 238, 255),
    rgba(153, 153, 102, 255),
    rgba(153, 85, 102, 255),
    rgba(170, 187, 187, 255),
    rgba(187, 153, 153, 255),
    rgba(204, 204, 153, 255),
    rgba(221, 187, 187, 255),
    rgba(221, 34, 85, 255),
    rgba(255, 238, 221, 255),
    rgba(255, 255, 255, 255),
  ],
  PC98_YUNA: [
    rgba(0, 0, 0, 255),
    rgba(16, 156, 140, 255),
    rgba(66, 33, 66, 255),
    rgba(82, 99, 99, 255),
    rgba(99, 99, 239, 255),
    rgba(140, 49, 49, 255),
    rgba(156, 173, 189, 255),
    rgba(189, 206, 255, 255),
    rgba(189, 49, 66, 255),
    rgba(222, 140, 115, 255),
    rgba(239, 49, 82, 255),
    rgba(255, 140, 156, 255),
    rgba(255, 173, 49, 255),
    rgba(255, 189, 173, 255),
    rgba(255, 222, 206, 255),
    rgba(255, 255, 255, 255),
  ],
  PC98_SPACE_DEPUTIES: [
    rgba(1, 1, 1, 255),
    rgba(1, 84, 220, 255),
    rgba(35, 171, 35, 255),
    rgba(69, 69, 69, 255),
    rgba(84, 186, 205, 255),
    rgba(103, 35, 16, 255),
    rgba(137, 137, 137, 255),
    rgba(171, 69, 205, 255),
    rgba(171, 84, 69, 255),
    rgba(186, 35, 35, 255),
    rgba(205, 186, 50, 255),
    rgba(205, 205, 205, 255),
    rgba(205, 84, 1, 255),
    rgba(220, 152, 118, 255),
  ],
  PC98_MAIDEN_CHERUB: [
    rgba(0, 0, 0, 255),
    rgba(0, 136, 51, 255),
    rgba(0, 68, 85, 255),
    rgba(85, 119, 136, 255),
    rgba(102, 102, 136, 255),
    rgba(102, 51, 51, 255),
    rgba(153, 102, 102, 255),
    rgba(153, 187, 204, 255),
    rgba(170, 153, 204, 255),
    rgba(187, 136, 136, 255),
    rgba(187, 68, 68, 255),
    rgba(221, 170, 170, 255),
    rgba(255, 221, 221, 255),
    rgba(255, 238, 221, 255),
    rgba(255, 255, 255, 255),
  ],
  PC98_NAIVE_VOYAGE: [
    rgba(0, 0, 0, 255),
    rgba(0, 68, 153, 255),
    rgba(34, 102, 0, 255),
    rgba(68, 34, 34, 255),
    rgba(68, 85, 85, 255),
    rgba(85, 153, 51, 255),
    rgba(119, 68, 51, 255),
    rgba(136, 153, 153, 255),
    rgba(153, 0, 0, 255),
    rgba(170, 102, 68, 255),
    rgba(170, 187, 238, 255),
    rgba(238, 153, 102, 255),
    rgba(238, 153, 51, 255),
    rgba(255, 187, 153, 255),
    rgba(255, 255, 255, 255),
  ],
  PC98_HAUNTSMAN: [
    rgba(0, 0, 0, 255),
    rgba(0, 51, 102, 255),
    rgba(34, 119, 136, 255),
    rgba(34, 170, 187, 255),
    rgba(68, 119, 68, 255),
    rgba(136, 0, 0, 255),
    rgba(136, 68, 34, 255),
    rgba(153, 187, 136, 255),
    rgba(187, 187, 187, 255),
    rgba(204, 102, 85, 255),
    rgba(238, 0, 0, 255),
    rgba(238, 153, 136, 255),
    rgba(255, 187, 170, 255),
    rgba(255, 204, 0, 255),
    rgba(255, 255, 255, 255),
  ],
  // https://color.adobe.com/sandy-stone-beach-ocean-diver-color-theme-15325/
  SANDY_STONE_BEACH: [
    rgba(232, 225, 177, 255),
    rgba(166, 161, 127, 255),
    rgba(240, 235, 202, 255),
    rgba(0, 100, 126, 255),
    rgba(0, 51, 51, 255),
  ],
  VAPORWAVE: [
    // modified http://www.colourlovers.com/palette/3636765/seapunk_vaporwave
    rgba(255, 106, 213, 255),
    rgba(199, 116, 232, 255),
    rgba(173, 140, 255, 255),
    rgba(135, 149, 232, 255),
    rgba(148, 208, 255, 255),
    rgba(0, 0, 0, 255),
  ],
  WIREDSOUND: [
    // https://fauux.neocities.org
    rgba(210, 115, 138, 255),
    rgba(0, 0, 0, 255),
    rgba(193, 180, 146, 255),
  ],

  // ── Film & Photography ──

  // https://en.wikipedia.org/wiki/Kodachrome
  KODACHROME: [
    rgba(200, 30, 20, 255), // rich red
    rgba(220, 170, 40, 255), // warm gold
    rgba(20, 60, 120, 255), // deep blue
    rgba(40, 120, 50, 255), // saturated green
    rgba(100, 60, 30, 255), // warm brown
    rgba(245, 230, 200, 255), // cream
    rgba(40, 30, 20, 255), // warm shadow
    rgba(255, 240, 220, 255), // warm highlight
  ],
  // https://en.wikipedia.org/wiki/Technicolor#Three-strip_Technicolor
  TECHNICOLOR: [
    rgba(220, 20, 20, 255), // vivid red
    rgba(0, 100, 90, 255), // deep teal-green
    rgba(230, 190, 40, 255), // golden yellow
    rgba(20, 40, 140, 255), // rich blue
    rgba(220, 170, 140, 255), // warm skin
    rgba(15, 10, 10, 255), // near-black
  ],
  // https://en.wikipedia.org/wiki/Cyanotype
  CYANOTYPE: [
    rgba(0, 35, 102, 255), // deep Prussian blue
    rgba(20, 80, 150, 255), // medium blue
    rgba(80, 140, 200, 255), // mid-tone
    rgba(160, 200, 230, 255), // pale blue
    rgba(245, 240, 225, 255), // paper white
  ],
  POLAROID: [
    rgba(200, 180, 160, 255),
    rgba(160, 180, 190, 255),
    rgba(230, 220, 200, 255),
    rgba(180, 140, 120, 255),
    rgba(190, 160, 170, 255),
    rgba(245, 240, 230, 255),
    rgba(60, 58, 68, 255),
    rgba(110, 100, 104, 255),
  ],
  // https://en.wikipedia.org/wiki/Daguerreotype
  DAGUERREOTYPE: [
    rgba(20, 22, 28, 255), // deep shadow
    rgba(80, 85, 95, 255), // dark oxidized
    rgba(140, 145, 155, 255), // warm silver
    rgba(200, 205, 215, 255), // mirror silver
    rgba(235, 230, 225, 255), // warm highlight
  ],

  // ── Art & Design Movements ──

  // https://en.wikipedia.org/wiki/Piet_Mondrian
  MONDRIAN: [
    rgba(221, 1, 0, 255), // red
    rgba(1, 1, 161, 255), // blue
    rgba(250, 201, 1, 255), // yellow
    rgba(0, 0, 0, 255), // black
    rgba(254, 254, 254, 255), // white
  ],
  // https://en.wikipedia.org/wiki/Pop_art
  POP_ART: [
    rgba(255, 20, 147, 255), // hot pink
    rgba(0, 80, 255, 255), // electric blue
    rgba(255, 230, 0, 255), // banana yellow
    rgba(255, 120, 0, 255), // orange
    rgba(100, 220, 0, 255), // lime green
    rgba(230, 0, 0, 255), // red
    rgba(0, 0, 0, 255), // black
    rgba(255, 255, 255, 255), // white
  ],
  // https://en.wikipedia.org/wiki/Bauhaus (Kandinsky color theory)
  BAUHAUS: [
    rgba(190, 30, 45, 255), // red
    rgba(33, 64, 154, 255), // blue
    rgba(248, 214, 78, 255), // yellow
    rgba(0, 0, 0, 255), // black
    rgba(255, 255, 255, 255), // white
    rgba(155, 155, 155, 255), // gray
  ],
  // https://en.wikipedia.org/wiki/Ukiyo-e
  UKIYO_E: [
    rgba(20, 16, 12, 255), // sumi black
    rgba(40, 50, 100, 255), // indigo
    rgba(200, 50, 30, 255), // vermillion (shu)
    rgba(180, 140, 60, 255), // ochre
    rgba(60, 100, 60, 255), // subdued green
    rgba(100, 150, 200, 255), // sky blue
    rgba(240, 230, 210, 255), // paper cream
    rgba(180, 80, 100, 255), // rose
  ],
  // https://en.wikipedia.org/wiki/Soviet_art
  SOVIET_POSTER: [
    rgba(200, 20, 20, 255), // bold red
    rgba(0, 0, 0, 255), // black
    rgba(240, 230, 210, 255), // cream / off-white
    rgba(200, 170, 50, 255), // gold
    rgba(60, 60, 60, 255), // dark gray
    rgba(80, 90, 50, 255), // olive
  ],
  SYNTHWAVE: [
    rgba(13, 2, 33, 255), // deep purple-black
    rgba(255, 41, 117, 255), // hot magenta
    rgba(0, 240, 255, 255), // electric cyan
    rgba(255, 230, 0, 255), // grid yellow
    rgba(21, 0, 80, 255), // deep blue
    rgba(204, 0, 255, 255), // neon pink
  ],

  // ── Monochrome CRT & Terminal ──

  // https://en.wikipedia.org/wiki/Monochrome_monitor (P3 amber phosphor)
  PHOSPHOR_AMBER: [
    rgba(0, 0, 0, 255),
    rgba(107, 52, 0, 255),
    rgba(204, 102, 0, 255),
    rgba(255, 176, 0, 255),
  ],
  // https://en.wikipedia.org/wiki/Monochrome_monitor (P1/P39 green phosphor)
  PHOSPHOR_GREEN: [
    rgba(0, 0, 0, 255),
    rgba(0, 59, 0, 255),
    rgba(0, 168, 0, 255),
    rgba(0, 255, 51, 255),
  ],
  // https://en.wikipedia.org/wiki/Monochrome_monitor (P4 blue-white phosphor)
  PHOSPHOR_WHITE: [
    rgba(0, 0, 0, 255),
    rgba(68, 68, 102, 255),
    rgba(153, 153, 187, 255),
    rgba(224, 224, 255, 255),
  ],
  // https://en.wikipedia.org/wiki/IBM_3270
  IBM_3278: [
    rgba(0, 0, 0, 255),
    rgba(10, 51, 0, 255),
    rgba(51, 255, 0, 255),
    rgba(102, 255, 102, 255),
  ],

  // ── Nature & Environment ──

  FOREST: [
    rgba(26, 47, 26, 255), // deep shadow
    rgba(45, 90, 39, 255), // dark green
    rgba(74, 124, 63, 255), // moss
    rgba(139, 105, 20, 255), // bark brown
    rgba(196, 163, 90, 255), // golden light
    rgba(232, 220, 200, 255), // sunlit highlight
  ],
  SUNSET: [
    rgba(26, 10, 46, 255), // deep purple
    rgba(107, 29, 94, 255), // magenta
    rgba(212, 20, 90, 255), // warm red
    rgba(255, 106, 0, 255), // orange
    rgba(255, 179, 71, 255), // light orange
    rgba(255, 236, 210, 255), // pale peach
  ],
  OCEAN: [
    rgba(12, 20, 69, 255), // deep navy
    rgba(27, 85, 131, 255), // mid blue
    rgba(46, 157, 174, 255), // teal
    rgba(127, 205, 205, 255), // seafoam
    rgba(240, 230, 211, 255), // sand
  ],
  DESERT: [
    rgba(44, 24, 16, 255), // shadow
    rgba(139, 69, 19, 255), // terracotta
    rgba(196, 149, 106, 255), // light clay
    rgba(222, 184, 135, 255), // burlywood
    rgba(245, 222, 179, 255), // wheat
    rgba(232, 216, 200, 255), // pale sand
  ],

  // ── Print & Process ──

  // https://en.wikipedia.org/wiki/Risograph (standard ink catalog)
  RISOGRAPH: [
    rgba(255, 72, 176, 255), // fluorescent pink
    rgba(0, 120, 191, 255), // blue
    rgba(255, 102, 94, 255), // red
    rgba(0, 169, 92, 255), // green
    rgba(255, 232, 0, 255), // yellow
    rgba(0, 0, 0, 255), // black
    rgba(255, 108, 47, 255), // orange
    rgba(0, 136, 138, 255), // teal
  ],
  NEWSPRINT: [
    rgba(0, 0, 0, 255), // ink black
    rgba(90, 90, 90, 255), // ink gray
    rgba(200, 184, 138, 255), // aged paper
    rgba(242, 232, 213, 255), // fresh paper
  ],
  // https://en.wikipedia.org/wiki/Blueprint
  BLUEPRINT: [
    rgba(0, 43, 92, 255), // deep blueprint
    rgba(26, 82, 118, 255), // mid blue
    rgba(124, 185, 232, 255), // pale blue
    rgba(240, 244, 248, 255), // paper white
  ],

  // ── Modern Aesthetic ──

  CYBERPUNK: [
    rgba(10, 10, 10, 255), // near-black
    rgba(26, 26, 46, 255), // dark blue
    rgba(0, 255, 255, 255), // cyan
    rgba(255, 0, 255, 255), // magenta
    rgba(57, 255, 20, 255), // matrix green
    rgba(255, 230, 0, 255), // yellow
  ],
  PASTEL: [
    rgba(255, 179, 186, 255),
    rgba(255, 223, 186, 255),
    rgba(255, 255, 186, 255),
    rgba(186, 255, 201, 255),
    rgba(186, 225, 255, 255),
    rgba(232, 186, 255, 255),
    rgba(91, 84, 112, 255),
    rgba(168, 148, 184, 255),
  ],

  // ── More Retro Platforms ──

  // https://en.wikipedia.org/wiki/Atari_ST#Graphics
  ATARI_ST: [
    rgba(255, 255, 255, 255),
    rgba(255, 0, 0, 255),
    rgba(0, 255, 0, 255),
    rgba(255, 255, 0, 255),
    rgba(0, 0, 255, 255),
    rgba(255, 0, 255, 255),
    rgba(0, 255, 255, 255),
    rgba(182, 182, 182, 255),
    rgba(109, 109, 109, 255),
    rgba(255, 109, 109, 255),
    rgba(109, 255, 109, 255),
    rgba(255, 255, 109, 255),
    rgba(109, 109, 255, 255),
    rgba(255, 109, 255, 255),
    rgba(109, 255, 255, 255),
    rgba(0, 0, 0, 255),
  ],
  // https://en.wikipedia.org/wiki/Virtual_Boy
  VIRTUAL_BOY: [
    rgba(0, 0, 0, 255),
    rgba(85, 0, 0, 255),
    rgba(170, 0, 0, 255),
    rgba(255, 0, 0, 255),
  ],
  // https://en.wikipedia.org/wiki/Game_Gear
  GAME_GEAR: [
    rgba(0, 0, 0, 255),
    rgba(85, 85, 85, 255),
    rgba(170, 170, 170, 255),
    rgba(255, 255, 255, 255),
    rgba(255, 0, 0, 255),
    rgba(0, 0, 255, 255),
    rgba(0, 170, 0, 255),
    rgba(255, 255, 0, 255),
    rgba(255, 85, 0, 255),
    rgba(0, 170, 255, 255),
    rgba(255, 0, 170, 255),
    rgba(170, 85, 0, 255),
    rgba(0, 170, 170, 255),
    rgba(170, 0, 255, 255),
    rgba(255, 170, 170, 255),
    rgba(170, 255, 170, 255),
  ],
  // https://en.wikipedia.org/wiki/WonderSwan
  WONDERSWAN: [
    rgba(255, 255, 255, 255),
    rgba(192, 192, 192, 255),
    rgba(160, 160, 160, 255),
    rgba(128, 128, 128, 255),
    rgba(96, 96, 96, 255),
    rgba(64, 64, 64, 255),
    rgba(32, 32, 32, 255),
    rgba(0, 0, 0, 255),
  ],
  // https://en.wikipedia.org/wiki/Neo_Geo_Pocket_Color
  NEO_GEO_POCKET: [
    rgba(0, 0, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(200, 48, 48, 255),
    rgba(48, 80, 200, 255),
    rgba(48, 176, 48, 255),
    rgba(224, 176, 48, 255),
    rgba(176, 48, 176, 255),
    rgba(48, 176, 176, 255),
    rgba(176, 96, 48, 255),
    rgba(240, 144, 160, 255),
    rgba(144, 144, 144, 255),
    rgba(96, 128, 48, 255),
    rgba(96, 48, 128, 255),
    rgba(176, 176, 176, 255),
    rgba(48, 48, 48, 255),
    rgba(224, 224, 176, 255),
  ],
  // https://en.wikipedia.org/wiki/TRS-80#Display
  TRS80: [rgba(0, 0, 0, 255), rgba(0, 255, 0, 255)],

  // ── Scientific & Imaging ──

  THERMAL: [
    rgba(0, 0, 0, 255), // cold (black)
    rgba(24, 0, 80, 255), // deep blue
    rgba(120, 0, 160, 255), // purple
    rgba(200, 0, 80, 255), // magenta
    rgba(255, 60, 0, 255), // red
    rgba(255, 160, 0, 255), // orange
    rgba(255, 240, 0, 255), // yellow
    rgba(255, 255, 255, 255), // hot (white)
  ],
  NIGHT_VISION: [
    rgba(0, 0, 0, 255),
    rgba(0, 20, 0, 255),
    rgba(0, 60, 0, 255),
    rgba(0, 120, 0, 255),
    rgba(10, 200, 10, 255),
    rgba(60, 255, 60, 255),
  ],
  XRAY: [
    rgba(0, 0, 0, 255),
    rgba(20, 30, 50, 255),
    rgba(60, 80, 120, 255),
    rgba(120, 150, 200, 255),
    rgba(200, 220, 240, 255),
    rgba(255, 255, 255, 255),
  ],
  RADAR: [
    rgba(0, 0, 0, 255), // background
    rgba(0, 40, 0, 255), // dark green
    rgba(0, 120, 0, 255), // sweep green
    rgba(0, 200, 40, 255), // contact green
    rgba(100, 255, 100, 255), // bright return
    rgba(255, 255, 0, 255), // alert yellow
    rgba(255, 60, 0, 255), // alert red
  ],

  // ── Seasons ──

  AUTUMN: [
    rgba(45, 20, 10, 255),
    rgba(140, 50, 10, 255),
    rgba(200, 80, 20, 255),
    rgba(230, 150, 30, 255),
    rgba(180, 30, 20, 255),
    rgba(100, 80, 30, 255),
    rgba(246, 220, 168, 255),
    rgba(138, 140, 58, 255),
  ],
  WINTER: [
    rgba(20, 30, 50, 255), // midnight
    rgba(60, 80, 120, 255), // steel blue
    rgba(140, 170, 200, 255), // frost
    rgba(200, 215, 230, 255), // ice
    rgba(240, 245, 255, 255), // snow
    rgba(100, 120, 140, 255), // slate
  ],
  SPRING: [
    rgba(255, 180, 200, 255),
    rgba(180, 230, 140, 255),
    rgba(255, 240, 150, 255),
    rgba(150, 200, 255, 255),
    rgba(220, 160, 255, 255),
    rgba(255, 255, 240, 255),
    rgba(63, 90, 60, 255),
    rgba(122, 90, 120, 255),
  ],

  // ── Decade Aesthetics ──

  SEVENTIES: [
    rgba(140, 60, 10, 255), // burnt orange
    rgba(180, 140, 40, 255), // harvest gold
    rgba(100, 80, 40, 255), // avocado
    rgba(80, 40, 20, 255), // brown
    rgba(200, 160, 100, 255), // tan
    rgba(240, 220, 180, 255), // cream
  ],
  EIGHTIES: [
    rgba(255, 0, 128, 255),
    rgba(0, 200, 255, 255),
    rgba(180, 0, 255, 255),
    rgba(255, 255, 0, 255),
    rgba(0, 255, 128, 255),
    rgba(255, 100, 0, 255),
    rgba(20, 10, 40, 255),
    rgba(255, 255, 255, 255),
  ],
  NINETIES: [
    rgba(0, 150, 150, 255),
    rgba(150, 0, 100, 255),
    rgba(200, 200, 0, 255),
    rgba(255, 100, 0, 255),
    rgba(0, 0, 0, 255),
    rgba(192, 192, 192, 255),
    rgba(255, 255, 255, 255),
  ],
  Y2K: [
    rgba(200, 200, 220, 255),
    rgba(180, 140, 255, 255),
    rgba(255, 150, 200, 255),
    rgba(0, 200, 255, 255),
    rgba(255, 255, 255, 255),
    rgba(100, 100, 120, 255),
    rgba(30, 30, 50, 255),
  ],

  // ── Art & Culture (continued) ──

  // https://en.wikipedia.org/wiki/Art_Deco
  ART_DECO: [
    rgba(0, 0, 0, 255), // black
    rgba(195, 155, 70, 255), // gold
    rgba(40, 70, 60, 255), // dark jade
    rgba(180, 40, 30, 255), // lacquer red
    rgba(230, 220, 200, 255), // ivory
    rgba(100, 120, 110, 255), // verdigris
  ],
  // https://en.wikipedia.org/wiki/Memphis_Group
  MEMPHIS_MILANO: [
    rgba(255, 100, 120, 255), // coral pink
    rgba(0, 180, 200, 255), // turquoise
    rgba(255, 200, 0, 255), // bright yellow
    rgba(120, 60, 200, 255), // violet
    rgba(0, 0, 0, 255), // black
    rgba(240, 240, 240, 255), // off-white
    rgba(255, 150, 50, 255), // tangerine
    rgba(50, 200, 100, 255), // jade green
  ],
  // https://en.wikipedia.org/wiki/Art_Nouveau
  ART_NOUVEAU: [
    rgba(40, 50, 30, 255), // dark olive
    rgba(80, 110, 60, 255), // sage
    rgba(160, 140, 80, 255), // antique gold
    rgba(120, 50, 70, 255), // muted rose
    rgba(60, 80, 100, 255), // slate blue
    rgba(220, 210, 180, 255), // parchment
    rgba(140, 100, 60, 255), // bronze
    rgba(180, 160, 120, 255), // wheat
  ],
  BYZANTINE: [
    rgba(120, 20, 50, 255), // Tyrian purple
    rgba(180, 140, 20, 255), // gold leaf
    rgba(20, 40, 100, 255), // lapis lazuli
    rgba(160, 30, 20, 255), // vermillion
    rgba(40, 80, 50, 255), // malachite
    rgba(240, 230, 210, 255), // ivory
  ],

  // ── Film (continued) ──

  NOIR: [
    rgba(0, 0, 0, 255), // black
    rgba(30, 30, 35, 255), // near-black
    rgba(70, 70, 80, 255), // dark gray
    rgba(120, 120, 130, 255), // medium gray
    rgba(180, 180, 185, 255), // light gray
    rgba(240, 235, 230, 255), // warm white
  ],
  AUTOCHROME: [
    rgba(50, 40, 30, 255),
    rgba(80, 100, 60, 255),
    rgba(160, 100, 60, 255),
    rgba(100, 70, 100, 255),
    rgba(140, 130, 100, 255),
    rgba(200, 180, 140, 255),
    rgba(80, 80, 110, 255),
    rgba(180, 140, 100, 255),
    rgba(20, 16, 14, 255),
    rgba(236, 226, 204, 255),
  ],
  // https://en.wikipedia.org/wiki/Lomography
  LOMOGRAPHY: [
    rgba(0, 0, 0, 255), // crushed black
    rgba(200, 40, 60, 255), // saturated red
    rgba(40, 160, 60, 255), // vivid green
    rgba(20, 60, 160, 255), // deep blue
    rgba(240, 200, 0, 255), // saturated yellow
    rgba(220, 80, 160, 255), // magenta
    rgba(255, 240, 200, 255), // blown highlight
  ],
  CROSS_PROCESS: [
    rgba(0, 30, 30, 255),
    rgba(60, 180, 120, 255),
    rgba(200, 220, 80, 255),
    rgba(255, 200, 100, 255),
    rgba(80, 40, 120, 255),
    rgba(255, 120, 80, 255),
    rgba(245, 250, 220, 255),
  ],

  // ── Material & Texture ──

  MARBLE: [
    rgba(240, 238, 235, 255), // white marble
    rgba(200, 195, 190, 255), // warm gray
    rgba(160, 155, 148, 255), // mid vein
    rgba(120, 115, 108, 255), // dark vein
    rgba(80, 75, 70, 255), // deep crack
    rgba(45, 42, 38, 255), // darkest vein
  ],
  RUST: [
    rgba(40, 20, 10, 255), // deep oxide
    rgba(120, 50, 20, 255), // dark rust
    rgba(180, 80, 30, 255), // rust orange
    rgba(200, 120, 60, 255), // light rust
    rgba(160, 140, 100, 255), // patina
    rgba(220, 200, 170, 255), // bare metal
  ],
  NEON_SIGN: [
    rgba(5, 5, 15, 255), // night sky
    rgba(255, 20, 60, 255), // red neon
    rgba(20, 200, 255, 255), // blue neon
    rgba(255, 100, 200, 255), // pink neon
    rgba(50, 255, 100, 255), // green neon
    rgba(255, 200, 40, 255), // gold neon
  ],
  STAINED_GLASS: [
    rgba(10, 10, 10, 255), // lead
    rgba(180, 20, 20, 255), // ruby
    rgba(20, 40, 160, 255), // cobalt
    rgba(180, 160, 20, 255), // amber
    rgba(20, 130, 50, 255), // emerald
    rgba(160, 40, 160, 255), // amethyst
    rgba(240, 220, 180, 255), // clear/daylight
  ],

  // ── Music Genre ──

  GRUNGE: [
    rgba(30, 25, 20, 255),
    rgba(80, 60, 40, 255),
    rgba(120, 100, 70, 255),
    rgba(60, 70, 50, 255),
    rgba(140, 130, 110, 255),
    rgba(180, 170, 150, 255),
    rgba(220, 214, 196, 255),
  ],
  JAZZ: [
    rgba(10, 5, 20, 255), // smoky black
    rgba(60, 20, 80, 255), // deep purple
    rgba(180, 120, 40, 255), // brass gold
    rgba(140, 30, 30, 255), // velvet red
    rgba(30, 50, 100, 255), // midnight blue
    rgba(200, 180, 140, 255), // warm spotlight
  ],
  REGGAE: [
    rgba(0, 0, 0, 255), // black
    rgba(200, 40, 30, 255), // red
    rgba(240, 190, 0, 255), // gold
    rgba(0, 130, 40, 255), // green
    rgba(255, 255, 255, 255), // white
  ],

  // ── Regional & Cultural ──

  // https://en.wikipedia.org/wiki/Persian_miniature
  PERSIAN_MINIATURE: [
    rgba(20, 30, 100, 255), // lapis lazuli
    rgba(0, 150, 160, 255), // turquoise
    rgba(210, 170, 50, 255), // gold leaf
    rgba(200, 40, 30, 255), // vermillion
    rgba(220, 180, 50, 255), // saffron
    rgba(240, 230, 210, 255), // ivory
    rgba(30, 20, 80, 255), // deep indigo
  ],
  // https://en.wikipedia.org/wiki/Indigenous_Australian_art
  ABORIGINAL: [
    rgba(160, 50, 20, 255), // red ochre
    rgba(200, 160, 40, 255), // yellow ochre
    rgba(230, 220, 200, 255), // white clay
    rgba(30, 25, 20, 255), // charcoal
    rgba(120, 60, 25, 255), // burnt sienna
  ],
  // https://en.wikipedia.org/wiki/Zellige
  MOROCCAN: [
    rgba(20, 50, 140, 255), // cobalt blue
    rgba(220, 170, 40, 255), // saffron gold
    rgba(180, 80, 40, 255), // terracotta
    rgba(0, 120, 60, 255), // emerald
    rgba(240, 230, 200, 255), // cream
    rgba(50, 30, 15, 255), // deep brown
  ],
  NORDIC: [
    rgba(180, 195, 210, 255), // icy blue-gray
    rgba(20, 35, 60, 255), // deep navy
    rgba(240, 235, 225, 255), // birch white
    rgba(180, 40, 50, 255), // lingonberry red
    rgba(40, 80, 50, 255), // pine green
    rgba(90, 100, 110, 255), // slate
  ],
  // https://en.wikipedia.org/wiki/Chinese_ceramics
  CHINESE_PORCELAIN: [
    rgba(20, 50, 130, 255), // cobalt blue
    rgba(120, 160, 210, 255), // pale blue
    rgba(245, 242, 238, 255), // glaze white
    rgba(10, 20, 60, 255), // dark indigo
    rgba(250, 245, 235, 255), // warm off-white
  ],
  // https://en.wikipedia.org/wiki/Maya_blue
  MAYAN: [
    rgba(70, 130, 180, 255), // Maya blue
    rgba(0, 120, 60, 255), // jade green
    rgba(200, 40, 20, 255), // cinnabar red
    rgba(20, 15, 10, 255), // obsidian black
    rgba(230, 220, 200, 255), // limestone white
    rgba(80, 45, 25, 255), // cacao brown
  ],
  // https://en.wikipedia.org/wiki/Kintsugi
  KINTSUGI: [
    rgba(210, 170, 50, 255), // gold
    rgba(230, 220, 200, 255), // crackle cream
    rgba(40, 35, 30, 255), // deep charcoal
    rgba(140, 180, 140, 255), // celadon green
    rgba(160, 30, 20, 255), // warm lacquer red
  ],
  WABI_SABI: [
    rgba(120, 95, 70, 255),
    rgba(80, 100, 60, 255),
    rgba(160, 140, 110, 255),
    rgba(180, 180, 175, 255),
    rgba(130, 150, 100, 255),
    rgba(44, 38, 32, 255),
    rgba(232, 224, 208, 255),
  ],

  // ── Weather & Atmosphere ──

  STORM: [
    rgba(30, 30, 35, 255), // charcoal
    rgba(60, 65, 75, 255), // dark slate
    rgba(100, 110, 130, 255), // blue-gray
    rgba(180, 190, 200, 255), // ozone pale
    rgba(240, 245, 255, 255), // lightning white
    rgba(60, 120, 130, 255), // rain teal
  ],
  FOG: [
    rgba(235, 235, 230, 255),
    rgba(200, 200, 198, 255),
    rgba(170, 165, 160, 255),
    rgba(150, 155, 165, 255),
    rgba(140, 150, 170, 255),
    rgba(60, 68, 76, 255),
    rgba(100, 110, 120, 255),
  ],
  AURORA: [
    rgba(10, 15, 40, 255),
    rgba(0, 200, 80, 255),
    rgba(0, 220, 220, 255),
    rgba(160, 50, 200, 255),
    rgba(120, 255, 120, 255),
    rgba(200, 120, 180, 255),
    rgba(20, 25, 35, 255),
    rgba(230, 255, 240, 255),
  ],
  VOLCANIC: [
    rgba(15, 10, 10, 255), // obsidian
    rgba(160, 30, 0, 255), // deep red-orange
    rgba(255, 120, 0, 255), // bright lava
    rgba(100, 90, 80, 255), // cooling gray
    rgba(200, 190, 180, 255), // ash white
  ],
  RAINBOW: [
    rgba(255, 0, 0, 255), // red
    rgba(255, 127, 0, 255), // orange
    rgba(255, 255, 0, 255), // yellow
    rgba(0, 200, 0, 255), // green
    rgba(0, 0, 255, 255), // blue
    rgba(75, 0, 130, 255), // indigo
    rgba(148, 0, 211, 255), // violet
  ],

  // ── Food & Organic ──

  COFFEE: [
    rgba(28, 14, 5, 255), // dark roast
    rgba(60, 31, 12, 255), // medium roast
    rgba(139, 94, 60, 255), // caramel
    rgba(212, 184, 150, 255), // cream
    rgba(245, 237, 224, 255), // milk foam
  ],
  WINE: [
    rgba(74, 0, 32, 255), // bordeaux
    rgba(114, 47, 55, 255), // merlot
    rgba(201, 123, 132, 255), // rosé
    rgba(232, 180, 184, 255), // blush
    rgba(247, 231, 206, 255), // champagne
  ],
  CANDY: [
    rgba(220, 20, 40, 255),
    rgba(255, 130, 180, 255),
    rgba(255, 240, 60, 255),
    rgba(80, 220, 60, 255),
    rgba(140, 50, 180, 255),
    rgba(255, 140, 0, 255),
    rgba(100, 180, 255, 255),
    rgba(255, 255, 255, 255),
    rgba(60, 20, 50, 255),
  ],
  SPICE: [
    rgba(220, 180, 30, 255),
    rgba(180, 50, 20, 255),
    rgba(140, 80, 40, 255),
    rgba(60, 120, 50, 255),
    rgba(230, 190, 60, 255),
    rgba(60, 30, 15, 255),
    rgba(246, 234, 208, 255),
  ],

  // ── Architecture & Interior ──

  ZEN_GARDEN: [
    rgba(220, 215, 200, 255), // raked gravel
    rgba(80, 110, 60, 255), // moss green
    rgba(120, 115, 105, 255), // wet stone
    rgba(190, 170, 90, 255), // bamboo gold
    rgba(40, 35, 30, 255), // shadow
    rgba(100, 140, 160, 255), // pond blue
  ],
  MID_CENTURY: [
    rgba(120, 70, 30, 255), // teak
    rgba(210, 170, 40, 255), // mustard
    rgba(80, 100, 50, 255), // olive
    rgba(200, 90, 30, 255), // burnt orange
    rgba(240, 235, 220, 255), // cream
    rgba(50, 50, 45, 255), // charcoal
  ],
  TERRACOTTA: [
    rgba(100, 40, 20, 255), // deep terra
    rgba(180, 100, 55, 255), // warm clay
    rgba(220, 180, 140, 255), // sun-bleached
    rgba(245, 240, 230, 255), // whitewash
    rgba(60, 35, 20, 255), // shadow umber
  ],

  // ── Digital & Interface Nostalgia ──

  // Norton Commander / DOS file manager
  DOS_NAVIGATOR: [
    rgba(0, 0, 170, 255), // DOS blue
    rgba(0, 170, 170, 255), // cyan text
    rgba(255, 255, 85, 255), // yellow highlight
    rgba(255, 255, 255, 255), // white
  ],
  // https://en.wikipedia.org/wiki/Ceefax (broadcast-shifted)
  // https://en.wikipedia.org/wiki/Windows_95
  WIN95: [
    rgba(0, 0, 0, 255), // black
    rgba(128, 0, 0, 255), // dark red
    rgba(0, 128, 0, 255), // dark green
    rgba(128, 128, 0, 255), // dark yellow
    rgba(0, 0, 128, 255), // navy (title bar)
    rgba(128, 0, 128, 255), // dark magenta
    rgba(0, 128, 128, 255), // desktop teal
    rgba(192, 192, 192, 255), // button face
    rgba(128, 128, 128, 255), // button shadow
    rgba(255, 0, 0, 255), // red
    rgba(0, 255, 0, 255), // green
    rgba(255, 255, 0, 255), // yellow
    rgba(0, 0, 255, 255), // blue
    rgba(255, 0, 255, 255), // magenta
    rgba(0, 255, 255, 255), // cyan
    rgba(255, 255, 255, 255), // white (highlight)
  ],
  // https://en.wikipedia.org/wiki/Workbench_(AmigaOS)
  WORKBENCH: [
    rgba(0, 85, 170, 255), // Amiga blue
    rgba(255, 255, 255, 255), // white
    rgba(0, 0, 0, 255), // black
    rgba(255, 136, 0, 255), // orange
  ],

  // ── Textile & Fashion ──

  // https://en.wikipedia.org/wiki/Royal_Stewart_tartan
  TARTAN: [
    rgba(180, 20, 20, 255), // deep red
    rgba(20, 30, 80, 255), // navy
    rgba(0, 80, 40, 255), // green
    rgba(230, 200, 40, 255), // yellow stripe
    rgba(0, 0, 0, 255), // black
    rgba(240, 240, 240, 255), // white stripe
  ],
  DENIM: [
    rgba(15, 20, 50, 255), // raw indigo
    rgba(30, 50, 100, 255), // dark wash
    rgba(70, 100, 150, 255), // medium wash
    rgba(140, 160, 190, 255), // faded
    rgba(220, 225, 235, 255), // bleached
  ],
  TIE_DYE: [
    rgba(220, 30, 30, 255),
    rgba(255, 140, 0, 255),
    rgba(255, 230, 0, 255),
    rgba(0, 180, 60, 255),
    rgba(30, 80, 220, 255),
    rgba(130, 40, 180, 255),
    rgba(255, 255, 255, 255),
    rgba(30, 20, 50, 255),
  ],

  // ── Photography (continued) ──

  // https://en.wikipedia.org/wiki/Tintype
  // https://en.wikipedia.org/wiki/Platinum_print
  PLATINUM_PRINT: [
    rgba(20, 18, 15, 255), // warm black
    rgba(80, 75, 65, 255), // warm dark gray
    rgba(160, 152, 140, 255), // warm light gray
    rgba(240, 232, 218, 255), // paper cream
  ],

  // ── Space & Astronomy ──

  NEBULA: [
    rgba(5, 5, 15, 255), // deep space
    rgba(180, 60, 100, 255), // hydrogen pink
    rgba(200, 150, 50, 255), // sulfur amber
    rgba(50, 160, 160, 255), // oxygen teal
    rgba(255, 255, 240, 255), // star white
    rgba(100, 60, 40, 255), // dust brown
    rgba(120, 50, 160, 255), // ionized purple
  ],
  MARS: [
    rgba(160, 70, 30, 255),
    rgba(200, 160, 100, 255),
    rgba(60, 45, 35, 255),
    rgba(210, 190, 160, 255),
    rgba(130, 50, 20, 255),
    rgba(20, 16, 15, 255),
    rgba(240, 220, 192, 255),
  ],

  // ── Gemstones & Minerals ──

  GEMSTONE: [
    rgba(180, 10, 30, 255), // ruby
    rgba(15, 50, 180, 255), // sapphire
    rgba(0, 130, 60, 255), // emerald
    rgba(120, 40, 180, 255), // amethyst
    rgba(220, 180, 40, 255), // topaz
    rgba(240, 240, 250, 255), // diamond
    rgba(10, 10, 10, 255), // onyx
    rgba(200, 180, 220, 255), // opal
  ],
  PATINA: [
    rgba(60, 40, 20, 255),
    rgba(50, 100, 70, 255),
    rgba(100, 160, 120, 255),
    rgba(170, 200, 170, 255),
    rgba(180, 120, 60, 255),
    rgba(20, 12, 8, 255),
    rgba(230, 240, 224, 255),
  ],

  // ── Game Aesthetic (continued) ──

  DUNGEON_CRAWL: [
    rgba(10, 8, 12, 255), // void black
    rgba(200, 140, 40, 255), // torch amber
    rgba(160, 20, 20, 255), // blood red
    rgba(120, 115, 110, 255), // stone gray
    rgba(60, 90, 40, 255), // moss green
    rgba(220, 210, 190, 255), // bone white
    rgba(140, 70, 30, 255), // rust brown
    rgba(60, 30, 70, 255), // shadow purple
  ],
  ACID_DREAM: [
    rgba(255, 0, 200, 255),
    rgba(0, 255, 60, 255),
    rgba(255, 120, 0, 255),
    rgba(80, 0, 180, 255),
    rgba(0, 255, 255, 255),
    rgba(255, 220, 0, 255),
    rgba(140, 0, 255, 255),
    rgba(255, 255, 255, 255),
    rgba(20, 0, 30, 255),
  ],
  PIXEL_NOIR: [
    rgba(10, 10, 15, 255), // near-black
    rgba(20, 25, 50, 255), // dark blue
    rgba(100, 110, 120, 255), // rain gray
    rgba(255, 40, 60, 255), // neon red accent
    rgba(200, 170, 140, 255), // skin tone
    rgba(240, 240, 245, 255), // white highlight
  ],

  // ── Signage & Transit ──

  HIGHWAY_SIGN: [
    rgba(0, 100, 60, 255),
    rgba(255, 255, 255, 255),
    rgba(255, 200, 0, 255),
    rgba(200, 20, 20, 255),
    rgba(0, 50, 130, 255),
    rgba(0, 0, 0, 255),
  ],
  // OSHA/ISO safety color coding
  SAFETY: [
    rgba(200, 20, 20, 255),
    rgba(255, 200, 0, 255),
    rgba(0, 140, 60, 255),
    rgba(0, 80, 180, 255),
    rgba(255, 120, 0, 255),
    rgba(255, 255, 255, 255),
    rgba(0, 0, 0, 255),
  ],

  // One for each film, from its darkest shadow to its lightest cloud. Derived from the
  // user-provided animated-film palette reference:
  // https://raw.githubusercontent.com/ewenme/ghibli/master/inst/extdata/palettes.yml
  MARINA_MANOR: [
    rgba(40, 35, 29, 255),
    rgba(14, 59, 82, 255),
    rgba(94, 45, 48, 255),
    rgba(99, 81, 67, 255),
    rgba(51, 93, 107, 255),
    rgba(28, 119, 163, 255),
    rgba(0, 142, 144, 255),
    rgba(149, 145, 142, 255),
    rgba(197, 163, 135, 255),
    rgba(103, 184, 214, 255),
    rgba(142, 187, 210, 255),
    rgba(233, 208, 151, 255),
    rgba(179, 221, 235, 255),
    rgba(243, 232, 204, 255),
  ],
  SALTSPRITE: [
    rgba(38, 32, 32, 255),
    rgba(20, 69, 76, 255),
    rgba(116, 45, 51, 255),
    rgba(76, 65, 63, 255),
    rgba(108, 88, 29, 255),
    rgba(116, 99, 83, 255),
    rgba(90, 111, 128, 255),
    rgba(39, 139, 154, 255),
    rgba(231, 91, 100, 255),
    rgba(222, 120, 98, 255),
    rgba(166, 160, 160, 255),
    rgba(216, 175, 57, 255),
    rgba(148, 197, 204, 255),
    rgba(232, 196, 162, 255),
    rgba(244, 227, 211, 255),
  ],
  SKYCASTLE: [
    rgba(20, 25, 31, 255),
    rgba(29, 38, 69, 255),
    rgba(64, 51, 105, 255),
    rgba(92, 89, 146, 255),
    rgba(119, 106, 61, 255),
    rgba(141, 147, 161, 255),
    rgba(174, 147, 190, 255),
    rgba(215, 202, 222, 255),
    rgba(180, 218, 229, 255),
    rgba(240, 215, 123, 255),
    rgba(218, 237, 243, 255),
    rgba(247, 234, 189, 255),
  ],
  WOLFSHADOW: [
    rgba(6, 20, 31, 255),
    rgba(58, 22, 10, 255),
    rgba(31, 39, 62, 255),
    rgba(116, 44, 20, 255),
    rgba(61, 79, 125, 255),
    rgba(205, 79, 56, 255),
    rgba(101, 112, 96, 255),
    rgba(131, 138, 144, 255),
    rgba(228, 140, 42, 255),
    rgba(186, 150, 138, 255),
    rgba(231, 167, 155, 255),
    rgba(179, 184, 177, 255),
    rgba(234, 216, 144, 255),
    rgba(245, 237, 201, 255),
  ],
  BATHHOUSE: [
    rgba(65, 26, 27, 255),
    rgba(31, 38, 46, 255),
    rgba(53, 56, 49, 255),
    rgba(131, 52, 55, 255),
    rgba(52, 92, 117, 255),
    rgba(97, 87, 75, 255),
    rgba(91, 107, 120, 255),
    rgba(143, 128, 147, 255),
    rgba(103, 185, 233, 255),
    rgba(195, 175, 151, 255),
    rgba(183, 217, 242, 255),
    rgba(225, 215, 203, 255),
    rgba(219, 235, 248, 255),
  ],
  HARVEST_MEMOIR: [
    rgba(6, 26, 33, 255),
    rgba(19, 46, 65, 255),
    rgba(38, 67, 47, 255),
    rgba(62, 98, 72, 255),
    rgba(77, 109, 147, 255),
    rgba(121, 111, 24, 255),
    rgba(136, 152, 141, 255),
    rgba(111, 179, 130, 255),
    rgba(146, 187, 217, 255),
    rgba(220, 202, 44, 255),
    rgba(177, 213, 187, 255),
    rgba(195, 218, 234, 255),
    rgba(236, 226, 139, 255),
  ],
  BROOMCOURIER: [
    rgba(89, 5, 20, 255),
    rgba(28, 26, 31, 255),
    rgba(181, 10, 42, 255),
    rgba(51, 53, 68, 255),
    rgba(6, 66, 90, 255),
    rgba(80, 65, 42, 255),
    rgba(64, 93, 97, 255),
    rgba(105, 91, 80, 255),
    rgba(14, 132, 180, 255),
    rgba(158, 131, 86, 255),
    rgba(217, 133, 148, 255),
    rgba(154, 154, 162, 255),
    rgba(126, 186, 194, 255),
    rgba(209, 183, 158, 255),
    rgba(192, 221, 225, 255),
    rgba(233, 219, 208, 255),
  ],
  BIGFUZZY: [
    rgba(10, 18, 21, 255),
    rgba(45, 42, 37, 255),
    rgba(88, 59, 43, 255),
    rgba(83, 76, 83, 255),
    rgba(68, 101, 144, 255),
    rgba(173, 129, 82, 255),
    rgba(149, 148, 146, 255),
    rgba(187, 167, 140, 255),
    rgba(161, 177, 200, 255),
    rgba(220, 211, 196, 255),
  ],
  ANIME_NINETIES_CEL: [
    rgba(29, 26, 38, 255),
    rgba(59, 51, 80, 255),
    rgba(107, 74, 94, 255),
    rgba(164, 87, 79, 255),
    rgba(217, 138, 108, 255),
    rgba(242, 189, 148, 255),
    rgba(251, 227, 196, 255),
    rgba(255, 248, 232, 255),
    rgba(91, 127, 166, 255),
    rgba(156, 195, 214, 255),
    rgba(77, 107, 74, 255),
    rgba(143, 174, 107, 255),
    rgba(194, 59, 67, 255),
    rgba(232, 178, 63, 255),
    rgba(122, 106, 98, 255),
    rgba(183, 169, 154, 255),
  ],
  ANIME_SUMMER_SKY: [
    rgba(20, 35, 63, 255),
    rgba(31, 79, 156, 255),
    rgba(47, 134, 220, 255),
    rgba(111, 192, 242, 255),
    rgba(191, 230, 250, 255),
    rgba(255, 255, 255, 255),
    rgba(220, 216, 236, 255),
    rgba(169, 168, 208, 255),
    rgba(31, 90, 58, 255),
    rgba(63, 148, 72, 255),
    rgba(142, 203, 79, 255),
    rgba(230, 238, 142, 255),
    rgba(246, 211, 176, 255),
    rgba(232, 155, 122, 255),
    rgba(200, 85, 61, 255),
    rgba(90, 74, 72, 255),
  ],
  ANIME_MAGICAL_GIRL: [
    rgba(58, 32, 72, 255),
    rgba(109, 58, 134, 255),
    rgba(167, 101, 196, 255),
    rgba(219, 166, 238, 255),
    rgba(255, 111, 174, 255),
    rgba(255, 169, 207, 255),
    rgba(255, 216, 232, 255),
    rgba(255, 250, 253, 255),
    rgba(86, 201, 232, 255),
    rgba(180, 240, 244, 255),
    rgba(255, 216, 79, 255),
    rgba(255, 242, 173, 255),
    rgba(245, 183, 154, 255),
    rgba(253, 224, 204, 255),
    rgba(122, 74, 92, 255),
    rgba(201, 58, 110, 255),
  ],
  ANIME_NEON_CITY: [
    rgba(7, 6, 15, 255),
    rgba(21, 18, 46, 255),
    rgba(43, 31, 92, 255),
    rgba(74, 44, 143, 255),
    rgba(138, 53, 194, 255),
    rgba(226, 63, 168, 255),
    rgba(255, 122, 184, 255),
    rgba(255, 201, 221, 255),
    rgba(13, 74, 107, 255),
    rgba(21, 144, 184, 255),
    rgba(63, 224, 236, 255),
    rgba(196, 251, 255, 255),
    rgba(255, 138, 60, 255),
    rgba(255, 211, 107, 255),
    rgba(74, 58, 82, 255),
    rgba(140, 111, 134, 255),
  ],
  ANIME_CHERRY_BLOSSOM: [
    rgba(46, 36, 48, 255),
    rgba(91, 63, 78, 255),
    rgba(143, 90, 102, 255),
    rgba(201, 128, 138, 255),
    rgba(238, 170, 180, 255),
    rgba(251, 208, 214, 255),
    rgba(255, 240, 241, 255),
    rgba(255, 255, 255, 255),
    rgba(111, 143, 184, 255),
    rgba(169, 200, 230, 255),
    rgba(220, 235, 247, 255),
    rgba(79, 110, 74, 255),
    rgba(138, 168, 106, 255),
    rgba(196, 210, 154, 255),
    rgba(243, 199, 164, 255),
    rgba(168, 68, 63, 255),
  ],
  ANIME_GIANT_ROBOT: [
    rgba(16, 19, 28, 255),
    rgba(42, 49, 66, 255),
    rgba(78, 90, 112, 255),
    rgba(135, 148, 168, 255),
    rgba(195, 204, 216, 255),
    rgba(247, 249, 251, 255),
    rgba(29, 63, 154, 255),
    rgba(63, 120, 224, 255),
    rgba(176, 31, 46, 255),
    rgba(236, 74, 60, 255),
    rgba(247, 181, 29, 255),
    rgba(255, 229, 138, 255),
    rgba(31, 107, 79, 255),
    rgba(95, 192, 138, 255),
    rgba(107, 63, 138, 255),
    rgba(232, 166, 124, 255),
  ],
  ANIME_GOLDEN_HOUR: [
    rgba(36, 26, 51, 255),
    rgba(74, 47, 85, 255),
    rgba(126, 65, 99, 255),
    rgba(185, 84, 92, 255),
    rgba(230, 127, 78, 255),
    rgba(249, 171, 77, 255),
    rgba(255, 213, 119, 255),
    rgba(255, 240, 189, 255),
    rgba(90, 95, 143, 255),
    rgba(154, 147, 184, 255),
    rgba(223, 185, 180, 255),
    rgba(58, 74, 60, 255),
    rgba(111, 122, 67, 255),
    rgba(179, 160, 75, 255),
    rgba(240, 181, 140, 255),
    rgba(138, 74, 58, 255),
  ],
  ANIME_RAINY_STREET: [
    rgba(15, 26, 34, 255),
    rgba(31, 50, 63, 255),
    rgba(54, 82, 95, 255),
    rgba(90, 122, 132, 255),
    rgba(138, 167, 171, 255),
    rgba(188, 207, 207, 255),
    rgba(230, 238, 236, 255),
    rgba(42, 63, 94, 255),
    rgba(79, 111, 154, 255),
    rgba(147, 174, 203, 255),
    rgba(51, 82, 74, 255),
    rgba(107, 143, 125, 255),
    rgba(217, 88, 74, 255),
    rgba(240, 166, 90, 255),
    rgba(230, 193, 164, 255),
    rgba(138, 106, 98, 255),
  ],

  // Pixel art palettes, as published at lospec.com/palette-list.
  PICO8_EXTENDED: [
    rgba(0, 0, 0, 255),
    rgba(29, 43, 83, 255),
    rgba(126, 37, 83, 255),
    rgba(0, 135, 81, 255),
    rgba(171, 82, 54, 255),
    rgba(95, 87, 79, 255),
    rgba(194, 195, 199, 255),
    rgba(255, 241, 232, 255),
    rgba(255, 0, 77, 255),
    rgba(255, 163, 0, 255),
    rgba(255, 236, 39, 255),
    rgba(0, 228, 54, 255),
    rgba(41, 173, 255, 255),
    rgba(131, 118, 156, 255),
    rgba(255, 119, 168, 255),
    rgba(255, 204, 170, 255),
    rgba(41, 24, 20, 255),
    rgba(17, 29, 53, 255),
    rgba(66, 33, 54, 255),
    rgba(18, 83, 89, 255),
    rgba(116, 47, 41, 255),
    rgba(73, 51, 59, 255),
    rgba(162, 136, 121, 255),
    rgba(243, 239, 125, 255),
    rgba(190, 18, 80, 255),
    rgba(255, 108, 36, 255),
    rgba(168, 231, 46, 255),
    rgba(0, 181, 67, 255),
    rgba(6, 90, 181, 255),
    rgba(117, 70, 101, 255),
    rgba(255, 110, 89, 255),
    rgba(255, 157, 129, 255),
  ],
  AAP_64: [
    rgba(6, 6, 8, 255),
    rgba(20, 16, 19, 255),
    rgba(59, 23, 37, 255),
    rgba(115, 23, 45, 255),
    rgba(180, 32, 42, 255),
    rgba(223, 62, 35, 255),
    rgba(250, 106, 10, 255),
    rgba(249, 163, 27, 255),
    rgba(255, 213, 65, 255),
    rgba(255, 252, 64, 255),
    rgba(214, 242, 100, 255),
    rgba(156, 219, 67, 255),
    rgba(89, 193, 53, 255),
    rgba(20, 160, 46, 255),
    rgba(26, 122, 62, 255),
    rgba(36, 82, 59, 255),
    rgba(18, 32, 32, 255),
    rgba(20, 52, 100, 255),
    rgba(40, 92, 196, 255),
    rgba(36, 159, 222, 255),
    rgba(32, 214, 199, 255),
    rgba(166, 252, 219, 255),
    rgba(255, 255, 255, 255),
    rgba(254, 243, 192, 255),
    rgba(250, 214, 184, 255),
    rgba(245, 160, 151, 255),
    rgba(232, 106, 115, 255),
    rgba(188, 74, 155, 255),
    rgba(121, 58, 128, 255),
    rgba(64, 51, 83, 255),
    rgba(36, 34, 52, 255),
    rgba(34, 28, 26, 255),
    rgba(50, 43, 40, 255),
    rgba(113, 65, 59, 255),
    rgba(187, 117, 71, 255),
    rgba(219, 164, 99, 255),
    rgba(244, 210, 156, 255),
    rgba(218, 224, 234, 255),
    rgba(179, 185, 209, 255),
    rgba(139, 147, 175, 255),
    rgba(109, 117, 141, 255),
    rgba(74, 84, 98, 255),
    rgba(51, 57, 65, 255),
    rgba(66, 36, 51, 255),
    rgba(91, 49, 56, 255),
    rgba(142, 82, 82, 255),
    rgba(186, 117, 106, 255),
    rgba(233, 181, 163, 255),
    rgba(227, 230, 255, 255),
    rgba(185, 191, 251, 255),
    rgba(132, 155, 228, 255),
    rgba(88, 141, 190, 255),
    rgba(71, 125, 133, 255),
    rgba(35, 103, 78, 255),
    rgba(50, 132, 100, 255),
    rgba(93, 175, 141, 255),
    rgba(146, 220, 186, 255),
    rgba(205, 247, 226, 255),
    rgba(228, 210, 170, 255),
    rgba(199, 176, 139, 255),
    rgba(160, 134, 98, 255),
    rgba(121, 103, 85, 255),
    rgba(90, 78, 68, 255),
    rgba(66, 57, 52, 255),
  ],
  APOLLO: [
    rgba(23, 32, 56, 255),
    rgba(37, 58, 94, 255),
    rgba(60, 94, 139, 255),
    rgba(79, 143, 186, 255),
    rgba(115, 190, 211, 255),
    rgba(164, 221, 219, 255),
    rgba(25, 51, 45, 255),
    rgba(37, 86, 46, 255),
    rgba(70, 130, 50, 255),
    rgba(117, 167, 67, 255),
    rgba(168, 202, 88, 255),
    rgba(208, 218, 145, 255),
    rgba(77, 43, 50, 255),
    rgba(122, 72, 65, 255),
    rgba(173, 119, 87, 255),
    rgba(192, 148, 115, 255),
    rgba(215, 181, 148, 255),
    rgba(231, 213, 179, 255),
    rgba(52, 28, 39, 255),
    rgba(96, 44, 44, 255),
    rgba(136, 75, 43, 255),
    rgba(190, 119, 43, 255),
    rgba(222, 158, 65, 255),
    rgba(232, 193, 112, 255),
    rgba(36, 21, 39, 255),
    rgba(65, 29, 49, 255),
    rgba(117, 36, 56, 255),
    rgba(165, 48, 48, 255),
    rgba(207, 87, 60, 255),
    rgba(218, 134, 62, 255),
    rgba(30, 29, 57, 255),
    rgba(64, 39, 81, 255),
    rgba(122, 54, 123, 255),
    rgba(162, 62, 140, 255),
    rgba(198, 81, 151, 255),
    rgba(223, 132, 165, 255),
    rgba(9, 10, 20, 255),
    rgba(16, 20, 31, 255),
    rgba(21, 29, 40, 255),
    rgba(32, 46, 55, 255),
    rgba(57, 74, 80, 255),
    rgba(87, 114, 119, 255),
    rgba(129, 151, 150, 255),
    rgba(168, 181, 178, 255),
    rgba(199, 207, 204, 255),
    rgba(235, 237, 233, 255),
  ],
  ARNE_16: [
    rgba(0, 0, 0, 255),
    rgba(73, 60, 43, 255),
    rgba(190, 38, 51, 255),
    rgba(224, 111, 139, 255),
    rgba(157, 157, 157, 255),
    rgba(164, 100, 34, 255),
    rgba(235, 137, 49, 255),
    rgba(247, 226, 107, 255),
    rgba(255, 255, 255, 255),
    rgba(27, 38, 50, 255),
    rgba(47, 72, 78, 255),
    rgba(68, 137, 26, 255),
    rgba(163, 206, 39, 255),
    rgba(0, 87, 132, 255),
    rgba(49, 162, 242, 255),
    rgba(178, 220, 239, 255),
  ],
  BUBBLEGUM_16: [
    rgba(22, 23, 26, 255),
    rgba(127, 6, 34, 255),
    rgba(214, 36, 17, 255),
    rgba(255, 132, 38, 255),
    rgba(255, 209, 0, 255),
    rgba(250, 253, 255, 255),
    rgba(255, 128, 164, 255),
    rgba(255, 38, 116, 255),
    rgba(148, 33, 106, 255),
    rgba(67, 0, 103, 255),
    rgba(35, 73, 117, 255),
    rgba(104, 174, 212, 255),
    rgba(191, 255, 60, 255),
    rgba(16, 210, 117, 255),
    rgba(0, 120, 153, 255),
    rgba(0, 40, 89, 255),
  ],
  CC_29: [
    rgba(242, 240, 229, 255),
    rgba(184, 181, 185, 255),
    rgba(134, 129, 136, 255),
    rgba(100, 99, 101, 255),
    rgba(69, 68, 79, 255),
    rgba(58, 56, 88, 255),
    rgba(33, 33, 35, 255),
    rgba(53, 43, 66, 255),
    rgba(67, 67, 106, 255),
    rgba(75, 128, 202, 255),
    rgba(104, 194, 211, 255),
    rgba(162, 220, 199, 255),
    rgba(237, 225, 158, 255),
    rgba(211, 160, 104, 255),
    rgba(180, 82, 82, 255),
    rgba(106, 83, 110, 255),
    rgba(75, 65, 88, 255),
    rgba(128, 73, 58, 255),
    rgba(167, 123, 91, 255),
    rgba(229, 206, 180, 255),
    rgba(194, 211, 104, 255),
    rgba(138, 176, 96, 255),
    rgba(86, 123, 121, 255),
    rgba(78, 88, 74, 255),
    rgba(123, 114, 67, 255),
    rgba(178, 180, 126, 255),
    rgba(237, 200, 196, 255),
    rgba(207, 138, 203, 255),
    rgba(95, 85, 106, 255),
  ],
  DAWNBRINGER_16: [
    rgba(20, 12, 28, 255),
    rgba(68, 36, 52, 255),
    rgba(48, 52, 109, 255),
    rgba(78, 74, 78, 255),
    rgba(133, 76, 48, 255),
    rgba(52, 101, 36, 255),
    rgba(208, 70, 72, 255),
    rgba(117, 113, 97, 255),
    rgba(89, 125, 206, 255),
    rgba(210, 125, 44, 255),
    rgba(133, 149, 161, 255),
    rgba(109, 170, 44, 255),
    rgba(210, 170, 153, 255),
    rgba(109, 194, 202, 255),
    rgba(218, 212, 94, 255),
    rgba(222, 238, 214, 255),
  ],
  DAWNBRINGER_32: [
    rgba(0, 0, 0, 255),
    rgba(34, 32, 52, 255),
    rgba(69, 40, 60, 255),
    rgba(102, 57, 49, 255),
    rgba(143, 86, 59, 255),
    rgba(223, 113, 38, 255),
    rgba(217, 160, 102, 255),
    rgba(238, 195, 154, 255),
    rgba(251, 242, 54, 255),
    rgba(153, 229, 80, 255),
    rgba(106, 190, 48, 255),
    rgba(55, 148, 110, 255),
    rgba(75, 105, 47, 255),
    rgba(82, 75, 36, 255),
    rgba(50, 60, 57, 255),
    rgba(63, 63, 116, 255),
    rgba(48, 96, 130, 255),
    rgba(91, 110, 225, 255),
    rgba(99, 155, 255, 255),
    rgba(95, 205, 228, 255),
    rgba(203, 219, 252, 255),
    rgba(255, 255, 255, 255),
    rgba(155, 173, 183, 255),
    rgba(132, 126, 135, 255),
    rgba(105, 106, 106, 255),
    rgba(89, 86, 82, 255),
    rgba(118, 66, 138, 255),
    rgba(172, 50, 50, 255),
    rgba(217, 87, 99, 255),
    rgba(215, 123, 186, 255),
    rgba(143, 151, 74, 255),
    rgba(138, 111, 48, 255),
  ],
  ENDESGA_16: [
    rgba(228, 166, 114, 255),
    rgba(184, 111, 80, 255),
    rgba(116, 63, 57, 255),
    rgba(63, 40, 50, 255),
    rgba(158, 40, 53, 255),
    rgba(229, 59, 68, 255),
    rgba(251, 146, 43, 255),
    rgba(255, 231, 98, 255),
    rgba(99, 198, 77, 255),
    rgba(50, 115, 69, 255),
    rgba(25, 61, 63, 255),
    rgba(79, 103, 129, 255),
    rgba(175, 191, 210, 255),
    rgba(255, 255, 255, 255),
    rgba(44, 232, 244, 255),
    rgba(4, 132, 209, 255),
  ],
  ENDESGA_32: [
    rgba(190, 74, 47, 255),
    rgba(215, 118, 67, 255),
    rgba(234, 212, 170, 255),
    rgba(228, 166, 114, 255),
    rgba(184, 111, 80, 255),
    rgba(115, 62, 57, 255),
    rgba(62, 39, 49, 255),
    rgba(162, 38, 51, 255),
    rgba(228, 59, 68, 255),
    rgba(247, 118, 34, 255),
    rgba(254, 174, 52, 255),
    rgba(254, 231, 97, 255),
    rgba(99, 199, 77, 255),
    rgba(62, 137, 72, 255),
    rgba(38, 92, 66, 255),
    rgba(25, 60, 62, 255),
    rgba(18, 78, 137, 255),
    rgba(0, 153, 219, 255),
    rgba(44, 232, 245, 255),
    rgba(255, 255, 255, 255),
    rgba(192, 203, 220, 255),
    rgba(139, 155, 180, 255),
    rgba(90, 105, 136, 255),
    rgba(58, 68, 102, 255),
    rgba(38, 43, 68, 255),
    rgba(24, 20, 37, 255),
    rgba(255, 0, 68, 255),
    rgba(104, 56, 108, 255),
    rgba(181, 80, 136, 255),
    rgba(246, 117, 122, 255),
    rgba(232, 183, 150, 255),
    rgba(194, 133, 105, 255),
  ],
  ENDESGA_64: [
    rgba(255, 0, 64, 255),
    rgba(19, 19, 19, 255),
    rgba(27, 27, 27, 255),
    rgba(39, 39, 39, 255),
    rgba(61, 61, 61, 255),
    rgba(93, 93, 93, 255),
    rgba(133, 133, 133, 255),
    rgba(180, 180, 180, 255),
    rgba(255, 255, 255, 255),
    rgba(199, 207, 221, 255),
    rgba(146, 161, 185, 255),
    rgba(101, 115, 146, 255),
    rgba(66, 76, 110, 255),
    rgba(42, 47, 78, 255),
    rgba(26, 25, 50, 255),
    rgba(14, 7, 27, 255),
    rgba(28, 18, 28, 255),
    rgba(57, 31, 33, 255),
    rgba(93, 44, 40, 255),
    rgba(138, 72, 54, 255),
    rgba(191, 111, 74, 255),
    rgba(230, 156, 105, 255),
    rgba(246, 202, 159, 255),
    rgba(249, 230, 207, 255),
    rgba(237, 171, 80, 255),
    rgba(224, 116, 56, 255),
    rgba(198, 69, 36, 255),
    rgba(142, 37, 29, 255),
    rgba(255, 80, 0, 255),
    rgba(237, 118, 20, 255),
    rgba(255, 162, 20, 255),
    rgba(255, 200, 37, 255),
    rgba(255, 235, 87, 255),
    rgba(211, 252, 126, 255),
    rgba(153, 230, 95, 255),
    rgba(90, 197, 79, 255),
    rgba(51, 152, 75, 255),
    rgba(30, 111, 80, 255),
    rgba(19, 76, 76, 255),
    rgba(12, 46, 68, 255),
    rgba(0, 57, 109, 255),
    rgba(0, 105, 170, 255),
    rgba(0, 152, 220, 255),
    rgba(0, 205, 249, 255),
    rgba(12, 241, 255, 255),
    rgba(148, 253, 255, 255),
    rgba(253, 210, 237, 255),
    rgba(243, 137, 245, 255),
    rgba(219, 63, 253, 255),
    rgba(122, 9, 250, 255),
    rgba(48, 3, 217, 255),
    rgba(12, 2, 147, 255),
    rgba(3, 25, 63, 255),
    rgba(59, 20, 67, 255),
    rgba(98, 36, 97, 255),
    rgba(147, 56, 143, 255),
    rgba(202, 82, 201, 255),
    rgba(200, 80, 134, 255),
    rgba(246, 129, 135, 255),
    rgba(245, 85, 93, 255),
    rgba(234, 50, 60, 255),
    rgba(196, 36, 48, 255),
    rgba(137, 30, 43, 255),
    rgba(87, 28, 39, 255),
  ],
  FANTASY_24: [
    rgba(31, 36, 10, 255),
    rgba(57, 87, 28, 255),
    rgba(165, 140, 39, 255),
    rgba(239, 172, 40, 255),
    rgba(239, 216, 161, 255),
    rgba(171, 92, 28, 255),
    rgba(24, 63, 57, 255),
    rgba(239, 105, 47, 255),
    rgba(239, 183, 117, 255),
    rgba(165, 98, 67, 255),
    rgba(119, 52, 33, 255),
    rgba(114, 65, 19, 255),
    rgba(42, 29, 13, 255),
    rgba(57, 42, 28, 255),
    rgba(104, 76, 60, 255),
    rgba(146, 126, 106, 255),
    rgba(39, 100, 104, 255),
    rgba(239, 58, 12, 255),
    rgba(69, 35, 13, 255),
    rgba(60, 159, 156, 255),
    rgba(155, 26, 10, 255),
    rgba(54, 23, 12, 255),
    rgba(85, 15, 10, 255),
    rgba(48, 15, 10, 255),
  ],
  ISLAND_JOY_16: [
    rgba(255, 255, 255, 255),
    rgba(109, 247, 193, 255),
    rgba(17, 173, 193, 255),
    rgba(96, 108, 129, 255),
    rgba(57, 52, 87, 255),
    rgba(30, 136, 117, 255),
    rgba(91, 179, 97, 255),
    rgba(161, 229, 90, 255),
    rgba(247, 228, 118, 255),
    rgba(249, 146, 82, 255),
    rgba(203, 77, 104, 255),
    rgba(106, 55, 113, 255),
    rgba(201, 36, 100, 255),
    rgba(244, 140, 182, 255),
    rgba(247, 182, 158, 255),
    rgba(155, 156, 130, 255),
  ],
  JOURNEY: [
    rgba(5, 9, 20, 255),
    rgba(17, 5, 36, 255),
    rgba(59, 6, 58, 255),
    rgba(105, 23, 73, 255),
    rgba(156, 50, 71, 255),
    rgba(212, 100, 83, 255),
    rgba(245, 161, 93, 255),
    rgba(255, 207, 142, 255),
    rgba(255, 122, 125, 255),
    rgba(255, 65, 125, 255),
    rgba(214, 26, 136, 255),
    rgba(148, 0, 122, 255),
    rgba(66, 0, 78, 255),
    rgba(34, 0, 41, 255),
    rgba(16, 7, 38, 255),
    rgba(37, 8, 44, 255),
    rgba(61, 17, 50, 255),
    rgba(115, 38, 61, 255),
    rgba(189, 64, 53, 255),
    rgba(237, 123, 57, 255),
    rgba(255, 184, 74, 255),
    rgba(255, 245, 64, 255),
    rgba(198, 216, 49, 255),
    rgba(119, 176, 42, 255),
    rgba(66, 144, 88, 255),
    rgba(44, 100, 94, 255),
    rgba(21, 60, 74, 255),
    rgba(5, 33, 55, 255),
    rgba(14, 4, 33, 255),
    rgba(12, 11, 66, 255),
    rgba(3, 39, 105, 255),
    rgba(20, 68, 145, 255),
    rgba(72, 139, 212, 255),
    rgba(120, 215, 255, 255),
    rgba(176, 255, 241, 255),
    rgba(250, 255, 255, 255),
    rgba(199, 212, 225, 255),
    rgba(146, 143, 184, 255),
    rgba(91, 83, 125, 255),
    rgba(57, 41, 70, 255),
    rgba(36, 20, 44, 255),
    rgba(14, 15, 44, 255),
    rgba(19, 34, 67, 255),
    rgba(26, 70, 107, 255),
    rgba(16, 144, 142, 255),
    rgba(40, 192, 116, 255),
    rgba(61, 255, 110, 255),
    rgba(248, 255, 184, 255),
    rgba(240, 194, 151, 255),
    rgba(207, 150, 140, 255),
    rgba(143, 87, 101, 255),
    rgba(82, 41, 75, 255),
    rgba(15, 2, 46, 255),
    rgba(53, 0, 59, 255),
    rgba(100, 0, 76, 255),
    rgba(155, 14, 62, 255),
    rgba(212, 30, 60, 255),
    rgba(237, 76, 64, 255),
    rgba(255, 151, 87, 255),
    rgba(212, 102, 47, 255),
    rgba(156, 52, 26, 255),
    rgba(105, 27, 34, 255),
    rgba(69, 12, 40, 255),
    rgba(45, 0, 46, 255),
  ],
  LOST_CENTURY: [
    rgba(209, 177, 135, 255),
    rgba(199, 123, 88, 255),
    rgba(174, 93, 64, 255),
    rgba(121, 68, 74, 255),
    rgba(75, 61, 68, 255),
    rgba(186, 145, 88, 255),
    rgba(146, 116, 65, 255),
    rgba(77, 69, 57, 255),
    rgba(119, 116, 59, 255),
    rgba(179, 165, 85, 255),
    rgba(210, 201, 165, 255),
    rgba(140, 171, 161, 255),
    rgba(75, 114, 110, 255),
    rgba(87, 72, 82, 255),
    rgba(132, 120, 117, 255),
    rgba(171, 155, 142, 255),
  ],
  LUX2K: [
    rgba(37, 19, 26, 255),
    rgba(61, 37, 59, 255),
    rgba(82, 59, 64, 255),
    rgba(31, 55, 54, 255),
    rgba(42, 90, 57, 255),
    rgba(66, 127, 59, 255),
    rgba(128, 165, 63, 255),
    rgba(187, 196, 78, 255),
    rgba(150, 198, 65, 255),
    rgba(204, 246, 31, 255),
    rgba(138, 150, 31, 255),
    rgba(92, 107, 83, 255),
    rgba(137, 90, 69, 255),
    rgba(209, 133, 30, 255),
    rgba(255, 213, 105, 255),
    rgba(191, 112, 77, 255),
    rgba(225, 161, 113, 255),
    rgba(230, 222, 202, 255),
    rgba(155, 76, 81, 255),
    rgba(128, 41, 84, 255),
    rgba(208, 25, 70, 255),
    rgba(232, 68, 68, 255),
    rgba(64, 54, 159, 255),
    rgba(113, 68, 255, 255),
    rgba(175, 105, 191, 255),
    rgba(234, 165, 255, 255),
    rgba(88, 128, 204, 255),
    rgba(98, 171, 212, 255),
    rgba(155, 240, 253, 255),
    rgba(202, 230, 245, 255),
    rgba(255, 255, 255, 255),
    rgba(167, 172, 186, 255),
    rgba(96, 96, 96, 255),
    rgba(86, 88, 123, 255),
    rgba(154, 133, 113, 255),
    rgba(223, 187, 179, 255),
  ],
  NA16: [
    rgba(140, 143, 174, 255),
    rgba(88, 69, 99, 255),
    rgba(62, 33, 55, 255),
    rgba(154, 99, 72, 255),
    rgba(215, 155, 125, 255),
    rgba(245, 237, 186, 255),
    rgba(192, 199, 65, 255),
    rgba(100, 125, 52, 255),
    rgba(228, 148, 58, 255),
    rgba(157, 48, 59, 255),
    rgba(210, 100, 113, 255),
    rgba(112, 55, 127, 255),
    rgba(126, 196, 193, 255),
    rgba(52, 133, 157, 255),
    rgba(23, 67, 75, 255),
    rgba(31, 14, 28, 255),
  ],
  RESURRECT_64: [
    rgba(46, 34, 47, 255),
    rgba(62, 53, 70, 255),
    rgba(98, 85, 101, 255),
    rgba(150, 108, 108, 255),
    rgba(171, 148, 122, 255),
    rgba(105, 79, 98, 255),
    rgba(127, 112, 138, 255),
    rgba(155, 171, 178, 255),
    rgba(199, 220, 208, 255),
    rgba(255, 255, 255, 255),
    rgba(110, 39, 39, 255),
    rgba(179, 56, 49, 255),
    rgba(234, 79, 54, 255),
    rgba(245, 125, 74, 255),
    rgba(174, 35, 52, 255),
    rgba(232, 59, 59, 255),
    rgba(251, 107, 29, 255),
    rgba(247, 150, 23, 255),
    rgba(249, 194, 43, 255),
    rgba(122, 48, 69, 255),
    rgba(158, 69, 57, 255),
    rgba(205, 104, 61, 255),
    rgba(230, 144, 78, 255),
    rgba(251, 185, 84, 255),
    rgba(76, 62, 36, 255),
    rgba(103, 102, 51, 255),
    rgba(162, 169, 71, 255),
    rgba(213, 224, 75, 255),
    rgba(251, 255, 134, 255),
    rgba(22, 90, 76, 255),
    rgba(35, 144, 99, 255),
    rgba(30, 188, 115, 255),
    rgba(145, 219, 105, 255),
    rgba(205, 223, 108, 255),
    rgba(49, 54, 56, 255),
    rgba(55, 78, 74, 255),
    rgba(84, 126, 100, 255),
    rgba(146, 169, 132, 255),
    rgba(178, 186, 144, 255),
    rgba(11, 94, 101, 255),
    rgba(11, 138, 143, 255),
    rgba(14, 175, 155, 255),
    rgba(48, 225, 185, 255),
    rgba(143, 248, 226, 255),
    rgba(50, 51, 83, 255),
    rgba(72, 74, 119, 255),
    rgba(77, 101, 180, 255),
    rgba(77, 155, 230, 255),
    rgba(143, 211, 255, 255),
    rgba(69, 41, 63, 255),
    rgba(107, 62, 117, 255),
    rgba(144, 94, 169, 255),
    rgba(168, 132, 243, 255),
    rgba(234, 173, 237, 255),
    rgba(117, 60, 84, 255),
    rgba(162, 75, 111, 255),
    rgba(207, 101, 127, 255),
    rgba(237, 128, 153, 255),
    rgba(131, 28, 93, 255),
    rgba(195, 36, 84, 255),
    rgba(240, 79, 120, 255),
    rgba(246, 129, 129, 255),
    rgba(252, 167, 144, 255),
    rgba(253, 203, 176, 255),
  ],
  ROSY_42: [
    rgba(33, 24, 27, 255),
    rgba(59, 32, 39, 255),
    rgba(125, 56, 51, 255),
    rgba(171, 81, 48, 255),
    rgba(207, 117, 43, 255),
    rgba(240, 181, 65, 255),
    rgba(255, 238, 131, 255),
    rgba(200, 212, 93, 255),
    rgba(99, 171, 63, 255),
    rgba(59, 125, 79, 255),
    rgba(47, 87, 83, 255),
    rgba(40, 53, 64, 255),
    rgba(27, 31, 33, 255),
    rgba(43, 43, 69, 255),
    rgba(58, 63, 94, 255),
    rgba(76, 104, 133, 255),
    rgba(79, 164, 184, 255),
    rgba(146, 232, 192, 255),
    rgba(245, 255, 232, 255),
    rgba(223, 224, 232, 255),
    rgba(163, 167, 194, 255),
    rgba(104, 111, 153, 255),
    rgba(64, 73, 115, 255),
    rgba(44, 53, 77, 255),
    rgba(20, 24, 46, 255),
    rgba(75, 29, 82, 255),
    rgba(105, 36, 100, 255),
    rgba(156, 42, 112, 255),
    rgba(204, 47, 123, 255),
    rgba(255, 82, 119, 255),
    rgba(255, 194, 161, 255),
    rgba(255, 137, 51, 255),
    rgba(230, 69, 57, 255),
    rgba(173, 47, 69, 255),
    rgba(120, 29, 79, 255),
    rgba(79, 29, 76, 255),
    rgba(41, 29, 43, 255),
    rgba(61, 41, 54, 255),
    rgba(82, 51, 63, 255),
    rgba(143, 77, 87, 255),
    rgba(189, 106, 98, 255),
    rgba(255, 174, 112, 255),
  ],
  SHELTZY32: [
    rgba(140, 255, 222, 255),
    rgba(69, 184, 179, 255),
    rgba(131, 151, 64, 255),
    rgba(201, 236, 133, 255),
    rgba(70, 198, 87, 255),
    rgba(21, 137, 104, 255),
    rgba(44, 91, 109, 255),
    rgba(34, 42, 92, 255),
    rgba(86, 106, 137, 255),
    rgba(139, 171, 191, 255),
    rgba(204, 226, 225, 255),
    rgba(255, 219, 165, 255),
    rgba(204, 172, 104, 255),
    rgba(163, 109, 62, 255),
    rgba(104, 60, 52, 255),
    rgba(0, 0, 0, 255),
    rgba(56, 0, 44, 255),
    rgba(102, 59, 147, 255),
    rgba(139, 114, 222, 255),
    rgba(156, 216, 252, 255),
    rgba(94, 150, 221, 255),
    rgba(57, 83, 192, 255),
    rgba(128, 12, 83, 255),
    rgba(195, 75, 145, 255),
    rgba(255, 148, 179, 255),
    rgba(189, 31, 63, 255),
    rgba(236, 97, 74, 255),
    rgba(255, 164, 104, 255),
    rgba(255, 246, 174, 255),
    rgba(255, 218, 112, 255),
    rgba(244, 176, 60, 255),
    rgba(255, 255, 255, 255),
  ],
  STEAM_LORDS: [
    rgba(33, 59, 37, 255),
    rgba(58, 96, 74, 255),
    rgba(79, 119, 84, 255),
    rgba(161, 159, 124, 255),
    rgba(119, 116, 79, 255),
    rgba(119, 92, 79, 255),
    rgba(96, 59, 58, 255),
    rgba(59, 33, 55, 255),
    rgba(23, 14, 25, 255),
    rgba(47, 33, 59, 255),
    rgba(67, 58, 96, 255),
    rgba(79, 82, 119, 255),
    rgba(101, 115, 140, 255),
    rgba(124, 148, 161, 255),
    rgba(160, 185, 186, 255),
    rgba(192, 209, 204, 255),
  ],
  SWEETIE_16: [
    rgba(26, 28, 44, 255),
    rgba(93, 39, 93, 255),
    rgba(177, 62, 83, 255),
    rgba(239, 125, 87, 255),
    rgba(255, 205, 117, 255),
    rgba(167, 240, 112, 255),
    rgba(56, 183, 100, 255),
    rgba(37, 113, 121, 255),
    rgba(41, 54, 111, 255),
    rgba(59, 93, 201, 255),
    rgba(65, 166, 246, 255),
    rgba(115, 239, 247, 255),
    rgba(244, 244, 244, 255),
    rgba(148, 176, 194, 255),
    rgba(86, 108, 134, 255),
    rgba(51, 60, 87, 255),
  ],
  VINIK24: [
    rgba(0, 0, 0, 255),
    rgba(111, 103, 118, 255),
    rgba(154, 154, 151, 255),
    rgba(197, 204, 184, 255),
    rgba(139, 85, 128, 255),
    rgba(195, 136, 144, 255),
    rgba(165, 147, 165, 255),
    rgba(102, 96, 146, 255),
    rgba(154, 79, 80, 255),
    rgba(194, 141, 117, 255),
    rgba(124, 161, 192, 255),
    rgba(65, 106, 163, 255),
    rgba(141, 98, 104, 255),
    rgba(190, 149, 92, 255),
    rgba(104, 172, 169, 255),
    rgba(56, 112, 128, 255),
    rgba(110, 105, 98, 255),
    rgba(147, 161, 103, 255),
    rgba(110, 170, 120, 255),
    rgba(85, 112, 100, 255),
    rgba(157, 159, 127, 255),
    rgba(126, 158, 153, 255),
    rgba(93, 104, 114, 255),
    rgba(67, 52, 85, 255),
  ],
  ZUGHY_32: [
    rgba(71, 45, 60, 255),
    rgba(94, 54, 67, 255),
    rgba(122, 68, 74, 255),
    rgba(160, 91, 83, 255),
    rgba(191, 121, 88, 255),
    rgba(238, 161, 96, 255),
    rgba(244, 204, 161, 255),
    rgba(182, 213, 60, 255),
    rgba(113, 170, 52, 255),
    rgba(57, 123, 68, 255),
    rgba(60, 89, 86, 255),
    rgba(48, 44, 46, 255),
    rgba(90, 83, 83, 255),
    rgba(125, 112, 113, 255),
    rgba(160, 147, 142, 255),
    rgba(207, 198, 184, 255),
    rgba(223, 246, 245, 255),
    rgba(138, 235, 241, 255),
    rgba(40, 204, 223, 255),
    rgba(57, 120, 168, 255),
    rgba(57, 71, 120, 255),
    rgba(57, 49, 75, 255),
    rgba(86, 64, 100, 255),
    rgba(142, 71, 140, 255),
    rgba(205, 96, 147, 255),
    rgba(255, 174, 182, 255),
    rgba(244, 180, 27, 255),
    rgba(244, 126, 27, 255),
    rgba(230, 72, 46, 255),
    rgba(169, 59, 59, 255),
    rgba(130, 112, 148, 255),
    rgba(79, 84, 107, 255),
  ],
  AMMO_8: [
    rgba(4, 12, 6, 255),
    rgba(17, 35, 24, 255),
    rgba(30, 58, 41, 255),
    rgba(48, 93, 66, 255),
    rgba(77, 128, 97, 255),
    rgba(137, 162, 87, 255),
    rgba(190, 220, 127, 255),
    rgba(238, 255, 204, 255),
  ],
  BERRY_NEBULA: [
    rgba(108, 237, 237, 255),
    rgba(108, 185, 201, 255),
    rgba(109, 133, 165, 255),
    rgba(110, 81, 129, 255),
    rgba(111, 29, 92, 255),
    rgba(79, 20, 70, 255),
    rgba(46, 10, 48, 255),
    rgba(13, 0, 26, 255),
  ],
  BLOODMOON21: [
    rgba(19, 3, 16, 255),
    rgba(29, 5, 24, 255),
    rgba(39, 7, 33, 255),
    rgba(60, 9, 33, 255),
    rgba(82, 11, 32, 255),
    rgba(125, 15, 31, 255),
    rgba(168, 20, 29, 255),
    rgba(211, 24, 28, 255),
    rgba(255, 37, 43, 255),
  ],
  CURIOSITIES: [
    rgba(70, 66, 94, 255),
    rgba(21, 120, 140, 255),
    rgba(0, 185, 190, 255),
    rgba(255, 238, 204, 255),
    rgba(255, 176, 163, 255),
    rgba(255, 105, 115, 255),
  ],
  DEMICHROME: [
    rgba(33, 30, 32, 255),
    rgba(85, 85, 104, 255),
    rgba(160, 160, 139, 255),
    rgba(233, 239, 236, 255),
  ],
  DREAMSCAPE8: [
    rgba(201, 204, 161, 255),
    rgba(202, 160, 90, 255),
    rgba(174, 106, 71, 255),
    rgba(139, 64, 73, 255),
    rgba(84, 51, 68, 255),
    rgba(81, 82, 98, 255),
    rgba(99, 120, 125, 255),
    rgba(142, 160, 145, 255),
  ],
  FUNKYFUTURE_8: [
    rgba(43, 15, 84, 255),
    rgba(171, 31, 101, 255),
    rgba(255, 79, 105, 255),
    rgba(255, 247, 248, 255),
    rgba(255, 129, 66, 255),
    rgba(255, 218, 69, 255),
    rgba(51, 104, 220, 255),
    rgba(73, 231, 236, 255),
  ],
  HOLLOW: [
    rgba(15, 15, 27, 255),
    rgba(86, 90, 117, 255),
    rgba(198, 183, 190, 255),
    rgba(250, 251, 246, 255),
  ],
  ICE_CREAM_GB: [
    rgba(124, 63, 88, 255),
    rgba(235, 107, 111, 255),
    rgba(249, 168, 117, 255),
    rgba(255, 246, 211, 255),
  ],
  KIROKAZE_GAMEBOY: [
    rgba(51, 44, 80, 255),
    rgba(70, 135, 143, 255),
    rgba(148, 227, 68, 255),
    rgba(226, 243, 228, 255),
  ],
  MIDNIGHT_ABLAZE: [
    rgba(255, 130, 116, 255),
    rgba(213, 60, 106, 255),
    rgba(124, 24, 60, 255),
    rgba(70, 14, 43, 255),
    rgba(49, 5, 30, 255),
    rgba(31, 5, 16, 255),
    rgba(19, 2, 8, 255),
  ],
  MIST_GB: [
    rgba(45, 27, 0, 255),
    rgba(30, 96, 110, 255),
    rgba(90, 185, 168, 255),
    rgba(196, 240, 194, 255),
  ],
  MONITOR_GLOW: [rgba(34, 35, 35, 255), rgba(240, 246, 240, 255)],
  NYX8: [
    rgba(8, 20, 30, 255),
    rgba(15, 42, 63, 255),
    rgba(32, 57, 79, 255),
    rgba(246, 214, 189, 255),
    rgba(195, 163, 138, 255),
    rgba(153, 117, 119, 255),
    rgba(129, 98, 113, 255),
    rgba(78, 73, 95, 255),
  ],
  OIL_6: [
    rgba(251, 245, 239, 255),
    rgba(242, 211, 171, 255),
    rgba(198, 159, 165, 255),
    rgba(139, 109, 156, 255),
    rgba(73, 77, 126, 255),
    rgba(39, 39, 68, 255),
  ],
  POLLEN8: [
    rgba(115, 70, 76, 255),
    rgba(171, 86, 117, 255),
    rgba(238, 106, 124, 255),
    rgba(255, 167, 165, 255),
    rgba(255, 224, 126, 255),
    rgba(255, 231, 214, 255),
    rgba(114, 220, 187, 255),
    rgba(52, 172, 186, 255),
  ],
  RUST_GOLD_8: [
    rgba(246, 205, 38, 255),
    rgba(172, 107, 38, 255),
    rgba(86, 50, 38, 255),
    rgba(51, 28, 23, 255),
    rgba(187, 127, 87, 255),
    rgba(114, 89, 86, 255),
    rgba(57, 57, 57, 255),
    rgba(32, 32, 32, 255),
  ],
  SLSO8: [
    rgba(13, 43, 69, 255),
    rgba(32, 60, 86, 255),
    rgba(84, 78, 104, 255),
    rgba(141, 105, 122, 255),
    rgba(208, 129, 89, 255),
    rgba(255, 170, 94, 255),
    rgba(255, 212, 163, 255),
    rgba(255, 236, 214, 255),
  ],
  TWILIGHT_5: [
    rgba(251, 187, 173, 255),
    rgba(238, 134, 149, 255),
    rgba(74, 122, 150, 255),
    rgba(51, 63, 88, 255),
    rgba(41, 40, 49, 255),
  ],
  WAVERATOR: [
    rgba(12, 13, 20, 255),
    rgba(24, 28, 40, 255),
    rgba(35, 49, 61, 255),
    rgba(51, 80, 93, 255),
    rgba(78, 127, 125, 255),
    rgba(83, 167, 136, 255),
    rgba(112, 211, 139, 255),
    rgba(203, 255, 216, 255),
  ],
  WPLACE_SIMPLE: wplaceSimple,
  WPLACE_COMPLETE: [
    ...wplaceSimple,
    // Keep the repeated gray so imported palettes match the original file.
    rgba(170, 170, 170, 255),
    rgba(170, 170, 170, 255),
    rgba(165, 14, 30, 255),
    rgba(250, 128, 114, 255),
    rgba(228, 92, 26, 255),
    rgba(156, 132, 49, 255),
    rgba(197, 173, 49, 255),
    rgba(232, 212, 95, 255),
    rgba(74, 107, 58, 255),
    rgba(90, 148, 74, 255),
    rgba(132, 197, 115, 255),
    rgba(15, 121, 159, 255),
    rgba(187, 250, 242, 255),
    rgba(125, 199, 255, 255),
    rgba(77, 49, 184, 255),
    rgba(74, 66, 132, 255),
    rgba(122, 113, 196, 255),
    rgba(181, 174, 241, 255),
    rgba(155, 82, 73, 255),
    rgba(209, 128, 120, 255),
    rgba(250, 182, 164, 255),
    rgba(219, 164, 99, 255),
    rgba(123, 99, 82, 255),
    rgba(156, 132, 107, 255),
    rgba(214, 181, 148, 255),
    rgba(209, 128, 81, 255),
    rgba(255, 197, 165, 255),
    rgba(109, 100, 63, 255),
    rgba(148, 140, 107, 255),
    rgba(205, 197, 158, 255),
    rgba(51, 57, 65, 255),
    rgba(109, 117, 141, 255),
    rgba(179, 185, 209, 255),
  ],
  // Maps, inks and pigments after printed and painted originals. The colors are chosen to match
  // descriptions of them, except the process inks, which follow ISO 12647.
  OS_POPULAR: [
    rgba(246, 241, 223, 255), // paper
    rgba(40, 37, 35, 255), // outline
    rgba(207, 116, 52, 255), // contours
    rgba(181, 82, 47, 255), // roads
    rgba(227, 181, 140, 255), // minor roads
    rgba(158, 191, 128, 255), // woods
    rgba(91, 122, 78, 255), // trees
    rgba(179, 214, 230, 255), // water
    rgba(74, 127, 166, 255), // shoreline
    rgba(156, 143, 126, 255), // hill shading
  ],
  OS_OLD_SERIES: [
    rgba(242, 235, 214, 255), // paper
    rgba(38, 34, 31, 255), // engraving
    rgba(107, 69, 43, 255), // hachures
    rgba(160, 124, 90, 255), // light hachures
    rgba(216, 198, 164, 255), // aged paper
    rgba(157, 179, 181, 255), // water
    rgba(169, 175, 134, 255), // parks
    rgba(201, 143, 124, 255), // boundaries
  ],
  LAYER_TINTS: [
    rgba(115, 172, 203, 255), // deep water
    rgba(199, 227, 237, 255), // shallows
    rgba(168, 199, 140, 255), // lowest land
    rgba(212, 222, 168, 255), // low land
    rgba(242, 230, 184, 255), // foothills
    rgba(217, 176, 125, 255), // hills
    rgba(176, 128, 92, 255), // high hills
    rgba(140, 106, 94, 255), // mountains
    rgba(191, 168, 179, 255), // high mountains
    rgba(247, 245, 242, 255), // peaks
    rgba(74, 58, 48, 255), // lettering
  ],
  SWISS_RELIEF: [
    rgba(250, 245, 230, 255), // lit snow
    rgba(242, 227, 184, 255), // sunlit slope
    rgba(211, 221, 190, 255), // valley
    rgba(169, 192, 154, 255), // meadow
    rgba(143, 163, 142, 255), // woods
    rgba(168, 175, 192, 255), // light shade
    rgba(111, 122, 148, 255), // shade
    rgba(71, 78, 99, 255), // deep shade
    rgba(184, 214, 232, 255), // lake
    rgba(140, 98, 57, 255), // contours
    rgba(64, 64, 63, 255), // rock
  ],
  USGS_QUADRANGLE: [
    rgba(251, 250, 245, 255), // paper
    rgba(31, 31, 31, 255), // culture
    rgba(153, 97, 58, 255), // contours
    rgba(217, 191, 166, 255), // contour tint
    rgba(199, 227, 184, 255), // woods
    rgba(95, 163, 90, 255), // vegetation
    rgba(189, 222, 242, 255), // water
    rgba(31, 102, 176, 255), // water lines
    rgba(200, 55, 45, 255), // roads
    rgba(242, 198, 192, 255), // built-up areas
    rgba(138, 91, 160, 255), // revisions
  ],
  SEA_CHART: [
    rgba(250, 250, 246, 255), // deep water
    rgba(204, 232, 242, 255), // shallow water
    rgba(148, 201, 227, 255), // shoals
    rgba(179, 204, 153, 255), // tidal flats
    rgba(242, 219, 163, 255), // land
    rgba(201, 169, 104, 255), // land detail
    rgba(168, 50, 125, 255), // magenta
    rgba(38, 38, 38, 255), // soundings
  ],
  STRATA_1815: [
    rgba(242, 234, 210, 255), // paper
    rgba(237, 204, 115, 255), // limestone
    rgba(140, 168, 128, 255), // chalk
    rgba(133, 158, 189, 255), // clay
    rgba(217, 140, 97, 255), // red marl
    rgba(204, 158, 168, 255), // sandstone
    rgba(179, 161, 191, 255), // lias
    rgba(194, 184, 107, 255), // sand
    rgba(133, 122, 117, 255), // coal
    rgba(46, 40, 35, 255), // engraving
  ],
  FIRE_INSURANCE: [
    rgba(241, 232, 210, 255), // paper
    rgba(227, 160, 160, 255), // brick
    rgba(239, 214, 117, 255), // timber
    rgba(143, 178, 204, 255), // stone
    rgba(163, 165, 163, 255), // iron
    rgba(143, 143, 94, 255), // adobe
    rgba(156, 107, 74, 255), // fireproof
    rgba(42, 39, 37, 255), // outline
  ],
  MEANDER_BELT: [
    rgba(243, 235, 214, 255), // paper
    rgba(224, 143, 127, 255), // rose
    rgba(242, 196, 141, 255), // apricot
    rgba(232, 219, 138, 255), // straw
    rgba(169, 192, 143, 255), // sage
    rgba(111, 163, 154, 255), // teal
    rgba(156, 193, 212, 255), // pale blue
    rgba(183, 155, 191, 255), // lilac
    rgba(192, 106, 75, 255), // rust
    rgba(255, 255, 255, 255), // present river
    rgba(59, 55, 50, 255), // outline
  ],
  UNDERGROUND_DIAGRAM: [
    rgba(255, 255, 255, 255), // paper
    rgba(28, 63, 148, 255), // dark blue
    rgba(220, 36, 31, 255), // red
    rgba(0, 125, 50, 255), // green
    rgba(178, 99, 0, 255), // brown
    rgba(255, 211, 41, 255), // yellow
    rgba(0, 152, 216, 255), // light blue
    rgba(155, 0, 88, 255), // magenta
    rgba(161, 165, 167, 255), // gray
    rgba(0, 0, 0, 255), // black
  ],
  OFFSET_INKS: [
    rgba(239, 241, 244, 255), // paper
    rgba(0, 151, 218, 255), // cyan
    rgba(216, 12, 122, 255), // magenta
    rgba(247, 224, 0, 255), // yellow
    rgba(40, 51, 128, 255), // cyan on magenta
    rgba(0, 143, 68, 255), // cyan on yellow
    rgba(215, 29, 36, 255), // magenta on yellow
    rgba(55, 55, 55, 255), // three inks
    rgba(40, 40, 40, 255), // black
  ],
  NEWSPRINT_INKS: [
    rgba(206, 204, 198, 255), // paper
    rgba(34, 149, 183, 255), // cyan
    rgba(196, 95, 134, 255), // magenta
    rgba(212, 193, 79, 255), // yellow
    rgba(93, 94, 133, 255), // cyan on magenta
    rgba(62, 142, 95, 255), // cyan on yellow
    rgba(193, 92, 84, 255), // magenta on yellow
    rgba(95, 94, 93, 255), // three inks
    rgba(88, 84, 78, 255), // black
  ],
  ENAMEL_SIGNS: [
    rgba(22, 38, 79, 255),
    rgba(36, 72, 154, 255),
    rgba(142, 35, 35, 255),
    rgba(31, 90, 68, 255),
    rgba(224, 177, 60, 255),
    rgba(243, 234, 210, 255),
    rgba(27, 26, 26, 255),
  ],
  MAGIC_LANTERN: [
    rgba(29, 28, 34, 255),
    rgba(85, 83, 90, 255),
    rgba(155, 151, 154, 255),
    rgba(230, 223, 210, 255),
    rgba(201, 138, 143, 255),
    rgba(143, 176, 196, 255),
    rgba(143, 159, 108, 255),
    rgba(217, 184, 116, 255),
  ],
  RECRUITING_POSTER: [
    rgba(20, 32, 63, 255),
    rgba(179, 38, 43, 255),
    rgba(123, 107, 67, 255),
    rgba(168, 154, 108, 255),
    rgba(230, 211, 165, 255),
    rgba(244, 234, 211, 255),
    rgba(42, 36, 32, 255),
  ],
  BALLET_COSTUME: [
    rgba(15, 110, 120, 255),
    rgba(29, 47, 102, 255),
    rgba(224, 69, 42, 255),
    rgba(240, 163, 38, 255),
    rgba(106, 47, 125, 255),
    rgba(215, 127, 161, 255),
    rgba(245, 230, 200, 255),
    rgba(23, 19, 28, 255),
  ],
  JAZZ_AGE: [
    rgba(13, 15, 20, 255),
    rgba(217, 178, 85, 255),
    rgba(138, 106, 44, 255),
    rgba(15, 111, 102, 255),
    rgba(197, 204, 208, 255),
    rgba(158, 31, 53, 255),
    rgba(243, 234, 214, 255),
  ],
  CONSTRUCTIVIST_PRINT: [
    rgba(200, 40, 30, 255),
    rgba(17, 17, 17, 255),
    rgba(127, 23, 18, 255),
    rgba(138, 129, 114, 255),
    rgba(216, 203, 171, 255),
    rgba(239, 230, 207, 255),
  ],
  OCEAN_LINER: [
    rgba(16, 20, 24, 255),
    rgba(185, 46, 39, 255),
    rgba(242, 237, 224, 255),
    rgba(169, 198, 211, 255),
    rgba(77, 127, 150, 255),
    rgba(47, 106, 92, 255),
    rgba(217, 185, 138, 255),
  ],
  DEPRESSION_GLASS: [
    rgba(242, 198, 198, 255),
    rgba(217, 143, 152, 255),
    rgba(188, 217, 174, 255),
    rgba(120, 171, 120, 255),
    rgba(227, 169, 78, 255),
    rgba(38, 66, 140, 255),
    rgba(246, 241, 228, 255),
    rgba(52, 57, 58, 255),
  ],
  PULP_COVER: [
    rgba(23, 18, 26, 255),
    rgba(125, 26, 31, 255),
    rgba(217, 50, 42, 255),
    rgba(246, 197, 49, 255),
    rgba(31, 127, 134, 255),
    rgba(232, 165, 124, 255),
    rgba(247, 234, 208, 255),
    rgba(59, 42, 87, 255),
  ],
  WARTIME_UTILITY: [
    rgba(61, 65, 40, 255),
    rgba(107, 111, 69, 255),
    rgba(77, 97, 120, 255),
    rgba(143, 74, 53, 255),
    rgba(185, 169, 138, 255),
    rgba(221, 210, 184, 255),
    rgba(36, 36, 31, 255),
  ],
  DINER: [
    rgba(201, 37, 45, 255),
    rgba(72, 184, 176, 255),
    rgba(247, 227, 161, 255),
    rgba(244, 169, 176, 255),
    rgba(251, 248, 239, 255),
    rgba(184, 192, 196, 255),
    rgba(26, 26, 28, 255),
  ],
  ATOMIC_KITCHEN: [
    rgba(124, 199, 191, 255),
    rgba(240, 133, 122, 255),
    rgba(200, 204, 74, 255),
    rgba(243, 208, 106, 255),
    rgba(246, 239, 224, 255),
    rgba(138, 143, 144, 255),
    rgba(51, 56, 60, 255),
  ],
  FILLMORE_POSTER: [
    rgba(232, 32, 58, 255),
    rgba(31, 79, 209, 255),
    rgba(20, 160, 90, 255),
    rgba(255, 122, 18, 255),
    rgba(247, 209, 23, 255),
    rgba(193, 42, 155, 255),
    rgba(43, 20, 92, 255),
    rgba(251, 238, 210, 255),
  ],
  MOD: [
    rgba(12, 12, 12, 255),
    rgba(255, 255, 255, 255),
    rgba(226, 35, 26, 255),
    rgba(27, 77, 179, 255),
    rgba(249, 200, 14, 255),
    rgba(242, 122, 168, 255),
    rgba(143, 199, 232, 255),
  ],
  SUPERGRAPHIC: [
    rgba(58, 29, 18, 255),
    rgba(122, 52, 23, 255),
    rgba(194, 81, 28, 255),
    rgba(238, 138, 42, 255),
    rgba(244, 187, 69, 255),
    rgba(249, 230, 192, 255),
    rgba(109, 122, 58, 255),
  ],
  DISCO: [
    rgba(18, 10, 28, 255),
    rgba(74, 26, 107, 255),
    rgba(194, 37, 127, 255),
    rgba(240, 99, 43, 255),
    rgba(249, 178, 51, 255),
    rgba(111, 208, 224, 255),
    rgba(207, 210, 220, 255),
    rgba(255, 244, 224, 255),
  ],
  FLAT_INTERFACE: [
    rgba(26, 188, 156, 255),
    rgba(52, 152, 219, 255),
    rgba(155, 89, 182, 255),
    rgba(241, 196, 15, 255),
    rgba(230, 126, 34, 255),
    rgba(231, 76, 60, 255),
    rgba(236, 240, 241, 255),
    rgba(44, 62, 80, 255),
  ],
  MILLENNIAL_PINK: [
    rgba(244, 201, 196, 255),
    rgba(232, 169, 162, 255),
    rgba(201, 111, 83, 255),
    rgba(169, 184, 159, 255),
    rgba(95, 116, 103, 255),
    rgba(247, 243, 238, 255),
    rgba(213, 208, 203, 255),
    rgba(47, 47, 51, 255),
  ],
  GRAINY_GRADIENT: [
    rgba(27, 15, 59, 255),
    rgba(90, 43, 214, 255),
    rgba(177, 77, 240, 255),
    rgba(255, 93, 108, 255),
    rgba(255, 159, 107, 255),
    rgba(255, 217, 184, 255),
    rgba(191, 227, 255, 255),
    rgba(247, 244, 255, 255),
  ],
  DOPAMINE_DRESSING: [
    rgba(255, 31, 163, 255),
    rgba(255, 107, 26, 255),
    rgba(31, 73, 255, 255),
    rgba(185, 242, 39, 255),
    rgba(200, 166, 255, 255),
    rgba(255, 214, 10, 255),
    rgba(255, 247, 236, 255),
    rgba(17, 16, 21, 255),
  ],
  PINK_HIGHWAYS: [
    rgba(18, 18, 18, 255), // outlines
    rgba(26, 28, 92, 255), // shadow
    rgba(232, 127, 176, 255), // motorway
    rgba(246, 209, 64, 255), // main road
    rgba(251, 226, 158, 255), // built-up land
    rgba(251, 241, 209, 255), // land
    rgba(119, 191, 148, 255), // park
    rgba(122, 184, 232, 255), // water
    rgba(255, 255, 255, 255), // street
  ],
  NEON_MAP: [
    rgba(11, 3, 24, 255),
    rgba(31, 10, 51, 255),
    rgba(69, 18, 92, 255),
    rgba(138, 31, 158, 255),
    rgba(255, 46, 151, 255),
    rgba(255, 138, 196, 255),
    rgba(15, 58, 82, 255),
    rgba(27, 231, 255, 255),
    rgba(244, 236, 255, 255),
  ],
  BEACH_HOTEL: [
    rgba(247, 161, 181, 255),
    rgba(251, 208, 201, 255),
    rgba(255, 243, 224, 255),
    rgba(143, 216, 210, 255),
    rgba(47, 167, 181, 255),
    rgba(184, 227, 194, 255),
    rgba(246, 221, 134, 255),
    rgba(232, 85, 127, 255),
    rgba(59, 58, 90, 255),
  ],
  LASER_PORTRAIT: [
    rgba(13, 10, 36, 255),
    rgba(43, 27, 94, 255),
    rgba(90, 45, 156, 255),
    rgba(176, 63, 196, 255),
    rgba(255, 95, 168, 255),
    rgba(63, 208, 255, 255),
    rgba(242, 201, 164, 255),
    rgba(253, 246, 255, 255),
  ],
  CASSETTE_LABELS: [
    rgba(25, 23, 21, 255),
    rgba(62, 58, 55, 255),
    rgba(141, 137, 128, 255),
    rgba(239, 231, 210, 255),
    rgba(216, 54, 47, 255),
    rgba(240, 127, 42, 255),
    rgba(245, 195, 59, 255),
    rgba(47, 127, 168, 255),
  ],
  AEROBICS_TAPE: [
    rgba(255, 79, 154, 255),
    rgba(255, 158, 203, 255),
    rgba(122, 79, 208, 255),
    rgba(54, 197, 216, 255),
    rgba(255, 225, 77, 255),
    rgba(255, 122, 69, 255),
    rgba(247, 242, 238, 255),
    rgba(42, 37, 64, 255),
  ],
  PAPER_CUP: [
    rgba(250, 250, 246, 255),
    rgba(207, 233, 230, 255),
    rgba(5, 179, 184, 255),
    rgba(0, 133, 154, 255),
    rgba(97, 41, 143, 255),
    rgba(58, 26, 92, 255),
  ],
  ARCADE_CARPET: [
    rgba(11, 8, 23, 255),
    rgba(42, 21, 87, 255),
    rgba(255, 31, 158, 255),
    rgba(26, 242, 230, 255),
    rgba(250, 242, 38, 255),
    rgba(107, 255, 64, 255),
    rgba(255, 115, 20, 255),
    rgba(242, 237, 255, 255),
  ],
  RAVE_FLYER: [
    rgba(10, 10, 10, 255),
    rgba(255, 230, 0, 255),
    rgba(255, 106, 0, 255),
    rgba(255, 20, 147, 255),
    rgba(57, 255, 20, 255),
    rgba(0, 194, 255, 255),
    rgba(106, 0, 255, 255),
    rgba(255, 255, 255, 255),
  ],
  CARTOON_SLIME: [
    rgba(95, 212, 36, 255),
    rgba(168, 240, 60, 255),
    rgba(255, 107, 15, 255),
    rgba(255, 184, 28, 255),
    rgba(107, 47, 160, 255),
    rgba(18, 165, 160, 255),
    rgba(232, 48, 111, 255),
    rgba(28, 28, 36, 255),
    rgba(255, 248, 231, 255),
  ],
  WINDBREAKER: [
    rgba(15, 163, 143, 255),
    rgba(91, 42, 145, 255),
    rgba(214, 39, 126, 255),
    rgba(31, 79, 196, 255),
    rgba(244, 196, 48, 255),
    rgba(245, 245, 245, 255),
    rgba(27, 29, 58, 255),
    rgba(239, 90, 42, 255),
  ],
  COFFEEHOUSE: [
    rgba(47, 31, 26, 255),
    rgba(122, 59, 36, 255),
    rgba(191, 95, 47, 255),
    rgba(220, 162, 58, 255),
    rgba(124, 130, 64, 255),
    rgba(63, 98, 102, 255),
    rgba(107, 53, 80, 255),
    rgba(236, 217, 176, 255),
  ],
  BEIGE_BOX: [
    rgba(216, 207, 180, 255),
    rgba(191, 180, 153, 255),
    rgba(160, 150, 128, 255),
    rgba(111, 106, 96, 255),
    rgba(60, 58, 56, 255),
    rgba(239, 233, 214, 255),
    rgba(63, 174, 73, 255),
    rgba(200, 64, 47, 255),
  ],
  SOFT_CLUB: [
    rgba(15, 34, 48, 255),
    rgba(36, 72, 92, 255),
    rgba(79, 133, 151, 255),
    rgba(143, 191, 198, 255),
    rgba(207, 230, 228, 255),
    rgba(244, 250, 248, 255),
    rgba(185, 216, 74, 255),
    rgba(217, 139, 95, 255),
  ],
  GLOSSY_AERO: [
    rgba(10, 61, 122, 255),
    rgba(24, 120, 201, 255),
    rgba(79, 183, 239, 255),
    rgba(191, 232, 251, 255),
    rgba(255, 255, 255, 255),
    rgba(63, 143, 31, 255),
    rgba(134, 201, 46, 255),
    rgba(216, 242, 138, 255),
    rgba(247, 181, 44, 255),
  ],
  FRUIT_PLASTIC: [
    rgba(27, 111, 179, 255),
    rgba(75, 184, 201, 255),
    rgba(123, 79, 168, 255),
    rgba(245, 138, 42, 255),
    rgba(140, 198, 63, 255),
    rgba(224, 68, 108, 255),
    rgba(233, 238, 240, 255),
    rgba(154, 165, 171, 255),
  ],
  SILHOUETTE_POSTERS: [
    rgba(10, 10, 10, 255),
    rgba(255, 255, 255, 255),
    rgba(151, 215, 0, 255),
    rgba(255, 45, 149, 255),
    rgba(255, 212, 0, 255),
    rgba(0, 181, 226, 255),
    rgba(138, 63, 252, 255),
    rgba(255, 106, 19, 255),
  ],
  FLIP_PHONE: [
    rgba(22, 16, 26, 255),
    rgba(255, 63, 164, 255),
    rgba(255, 169, 214, 255),
    rgba(255, 227, 241, 255),
    rgba(201, 204, 214, 255),
    rgba(139, 143, 156, 255),
    rgba(226, 184, 90, 255),
    rgba(127, 211, 240, 255),
  ],
  WEB_BADGES: [
    rgba(243, 111, 33, 255),
    rgba(255, 179, 71, 255),
    rgba(155, 203, 60, 255),
    rgba(63, 169, 245, 255),
    rgba(11, 95, 165, 255),
    rgba(238, 62, 128, 255),
    rgba(242, 242, 242, 255),
    rgba(125, 125, 125, 255),
    rgba(51, 51, 51, 255),
  ],
  SCENE_PROFILE: [
    rgba(5, 5, 5, 255),
    rgba(255, 10, 120, 255),
    rgba(182, 255, 0, 255),
    rgba(0, 168, 255, 255),
    rgba(122, 31, 209, 255),
    rgba(255, 255, 255, 255),
    rgba(110, 110, 110, 255),
    rgba(228, 0, 43, 255),
  ],
  CHROMOLITHOGRAPH: [
    rgba(243, 230, 203, 255), // paper
    rgba(232, 201, 160, 255), // buff tint
    rgba(237, 185, 163, 255), // flesh tint
    rgba(210, 115, 107, 255), // rose
    rgba(168, 50, 46, 255), // deep red
    rgba(217, 164, 65, 255), // gold
    rgba(143, 166, 107, 255), // light green
    rgba(69, 96, 63, 255), // dark green
    rgba(143, 176, 189, 255), // light blue
    rgba(63, 91, 122, 255), // dark blue
    rgba(122, 82, 54, 255), // brown
    rgba(43, 33, 28, 255), // key
  ],
  ENGRAVED_STAMPS: [
    rgba(244, 238, 223, 255), // paper
    rgba(163, 34, 58, 255), // carmine
    rgba(201, 87, 46, 255), // vermilion
    rgba(45, 74, 138, 255), // ultramarine
    rgba(47, 93, 80, 255), // bottle green
    rgba(107, 127, 58, 255), // olive
    rgba(94, 60, 43, 255), // sepia
    rgba(106, 63, 107, 255), // violet
    rgba(195, 138, 46, 255), // bistre
    rgba(52, 55, 60, 255), // slate
  ],
  LASCAUX: [
    rgba(239, 227, 204, 255), // calcite
    rgba(217, 191, 148, 255), // limestone
    rgba(209, 154, 63, 255), // yellow ochre
    rgba(185, 101, 47, 255), // burnt ochre
    rgba(142, 59, 34, 255), // red ochre
    rgba(91, 42, 30, 255), // dark red
    rgba(74, 59, 48, 255), // brown
    rgba(30, 26, 24, 255), // manganese black
  ],
  EGYPTIAN_TOMB: [
    rgba(241, 232, 211, 255), // gypsum
    rgba(31, 95, 168, 255), // Egyptian blue
    rgba(95, 160, 192, 255), // pale blue
    rgba(63, 143, 114, 255), // green frit
    rgba(156, 59, 36, 255), // red ochre
    rgba(207, 154, 60, 255), // yellow ochre
    rgba(240, 201, 59, 255), // orpiment
    rgba(201, 142, 104, 255), // skin
    rgba(31, 28, 26, 255), // soot
  ],
  APELLES: [
    rgba(240, 234, 220, 255), // Melian white
    rgba(216, 190, 140, 255), // white and ochre
    rgba(194, 147, 63, 255), // Attic ochre
    rgba(166, 90, 51, 255), // ochre and red
    rgba(138, 51, 36, 255), // Sinopian red
    rgba(185, 134, 116, 255), // flesh
    rgba(110, 106, 102, 255), // gray
    rgba(74, 42, 34, 255), // red and black
    rgba(29, 26, 25, 255), // black
  ],
  BAYEUX_WOOL: [
    rgba(230, 218, 189, 255), // linen
    rgba(181, 83, 60, 255), // terracotta
    rgba(138, 58, 48, 255), // dark red
    rgba(209, 162, 74, 255), // gold
    rgba(191, 174, 106, 255), // pale yellow
    rgba(124, 132, 80, 255), // olive green
    rgba(79, 107, 74, 255), // green
    rgba(94, 133, 131, 255), // blue-green
    rgba(53, 80, 106, 255), // blue
    rgba(34, 48, 63, 255), // dark blue
  ],
  GREAT_WAVE: [
    rgba(241, 233, 210, 255), // paper
    rgba(227, 211, 174, 255), // buff sky
    rgba(201, 191, 166, 255), // gray sky
    rgba(169, 191, 196, 255), // pale blue
    rgba(108, 149, 171, 255), // light blue
    rgba(47, 102, 144, 255), // Prussian blue
    rgba(31, 63, 102, 255), // deep blue
    rgba(27, 42, 68, 255), // indigo
    rgba(185, 139, 90, 255), // boats
  ],
  WPA_PARKS: [
    rgba(243, 231, 198, 255), // cream
    rgba(240, 182, 90, 255), // sun
    rgba(219, 122, 60, 255), // orange
    rgba(168, 69, 46, 255), // canyon
    rgba(107, 58, 46, 255), // brown
    rgba(143, 169, 160, 255), // sage
    rgba(63, 111, 106, 255), // teal
    rgba(43, 74, 58, 255), // pine
    rgba(126, 147, 181, 255), // haze
    rgba(47, 68, 112, 255), // dusk
    rgba(30, 33, 48, 255), // night
  ],
  EMPTY: [],
};

// Preserve direct name lookups while keeping enumeration and random choices current.
for (const [key, { colors }] of Object.entries(ARCHIVED_THEMES)) {
  Object.defineProperty(THEMES, key, { value: colors, enumerable: false });
}

export const THEME_CATEGORIES: Record<string, Array<{ key: string; desc: string }>> = {
  "CGA / EGA": [
    { key: "CGA", desc: "IBM Color Graphics Adapter — the original 16-color PC palette" },
    {
      key: "CGA_MICROSOFT_256",
      desc: "The 20 colors that Windows kept for itself on 256-color screens",
    },
    { key: "CGA_NTSC", desc: "CGA colors as they appeared through NTSC composite video" },
    { key: "CMYK", desc: "Cyan, magenta, yellow, black — print process primaries" },
    { key: "EGA_MODE4_PALETTE1_HIGH", desc: "CGA mode 4 palette 1 high intensity" },
    { key: "EGA_MODE4_PALETTE1_LOW", desc: "CGA mode 4 palette 1 — magenta, cyan, white on black" },
    { key: "EGA_MODE4_PALETTE2_HIGH", desc: "CGA mode 4 palette 2 high intensity" },
    { key: "EGA_MODE4_PALETTE2_LOW", desc: "CGA mode 4 palette 2 — green, red, yellow on black" },
    { key: "EGA_MODE5_PALETTE3_HIGH", desc: "CGA mode 5 palette 3 high intensity" },
    { key: "EGA_MODE5_PALETTE3_LOW", desc: "CGA mode 5 palette 3 — cyan, red, gray on black" },
  ],
  "Home Computers": [
    {
      key: "AMSTRAD_CPC",
      desc: "Amstrad CPC — all 27 colors, three levels for each of red, green and blue",
    },
    { key: "APPLE2", desc: "Apple II — 16-color hi-res palette with artifact colors" },
    {
      key: "ATARI_ST",
      desc: "Atari ST — the 16 colors the desktop starts with, from 512 possible",
    },
    { key: "C64", desc: "Commodore 64 — the best-selling 8-bit home computer" },
    { key: "C64_NTSC", desc: "C64 palette with NTSC color shift" },
    { key: "MAC2", desc: "Macintosh II — first color Mac, 16-color system palette" },
    { key: "MSX", desc: "MSX home computer — TI TMS9918 video chip palette" },
    { key: "MSX2_MODE6", desc: "MSX2 mode 6 — restricted 4-color subpalette" },
    { key: "TELETEXT_BBC_MICRO", desc: "BBC Micro teletext — 8 bold broadcast colors" },
    { key: "TRS80", desc: "TRS-80 — green phosphor monochrome, 2 colors" },
    { key: "VIC20", desc: "Commodore VIC-20 — warm-toned predecessor to the C64" },
    { key: "ZX_SPECTRUM", desc: "Sinclair ZX Spectrum — 15 colors, bright and normal variants" },
  ],
  "Consoles & Handhelds": [
    { key: "GAME_GEAR", desc: "Sega Game Gear — 12-bit color, 4096 possible" },
    { key: "GAMEBOY", desc: "Game Boy DMG — 4 shades of yellow-green LCD" },
    { key: "GAMEBOY_COLOR", desc: "Game Boy Color — boot ROM default palette" },
    { key: "GAMEBOY_POCKET", desc: "Game Boy Pocket — cooler gray-green LCD tones" },
    { key: "NEO_GEO_POCKET", desc: "Neo Geo Pocket Color — SNK's handheld 16-color palette" },
    { key: "NES", desc: "Nintendo Entertainment System — all 55 colors of the 2C02 PPU" },
    { key: "SEGA_MASTER_SYSTEM", desc: "Sega Master System — all 64 colors of its 6-bit RGB" },
    { key: "SNES", desc: "Super Nintendo — curated from 15-bit color space" },
    { key: "VIRTUAL_BOY", desc: "Virtual Boy — 4 shades of red on black" },
    { key: "WONDERSWAN", desc: "Bandai WonderSwan — 8-shade grayscale LCD" },
  ],
  "Fantasy Consoles": [
    { key: "PICO8", desc: "PICO-8 — beloved 16-color palette for pixel art" },
    { key: "PICO8_EXTENDED", desc: "PICO-8 with its 16 hidden colors — 32 in all" },
  ],
  "Pixel Art": [
    { key: "AAP_64", desc: "64 bright, saturated colors by Adigun A. Polack" },
    { key: "APOLLO", desc: "46 natural earth, leaf and sky colors by AdamCYounis" },
    { key: "ARNE_16", desc: "A classic of early pixel art by Arne" },
    { key: "BUBBLEGUM_16", desc: "Loud candy colors by PineappleOnPizza" },
    { key: "CC_29", desc: "29 calm, dusty colors by Alpha6" },
    {
      key: "DAWNBRINGER_16",
      desc: "Muted all-rounder by DawnBringer, made for the pixel art community",
    },
    { key: "DAWNBRINGER_32", desc: "The larger DawnBringer set, with room for skin and leaves" },
    { key: "ENDESGA_16", desc: "Punchy game colors by ENDESGA" },
    { key: "ENDESGA_32", desc: "Vivid and versatile, a favorite of indie games, by ENDESGA" },
    { key: "ENDESGA_64", desc: "Long, smooth ramps in every hue by ENDESGA" },
    { key: "FANTASY_24", desc: "Rust, moss and parchment for old quests" },
    { key: "ISLAND_JOY_16", desc: "Tropical and cheerful by Kerrie Lake" },
    { key: "JOURNEY", desc: "64 colors from deep space to desert sun by PineappleOnPizza" },
    { key: "LOST_CENTURY", desc: "Faded browns and teals by SurrealEmber" },
    { key: "LUX2K", desc: "Balanced colors with neon accents" },
    { key: "NA16", desc: "Warm and earthy with a plum shadow by Nauris" },
    { key: "RESURRECT_64", desc: "64 rich colors with purple shadows by Kerrie Lake" },
    { key: "ROSY_42", desc: "42 colors with warm reds and pinks by PineappleOnPizza" },
    { key: "SHELTZY32", desc: "Clear, playful colors by NatTorpedia" },
    { key: "STEAM_LORDS", desc: "Foggy metal, moss and brick by Slynyrd" },
    { key: "SWEETIE_16", desc: "The soft, clear colors of the TIC-80 console by GrafxKid" },
    { key: "VINIK24", desc: "24 low-contrast pastels by Vinik" },
    { key: "WPLACE_SIMPLE", desc: "Wplace.live — 31 free colors" },
    { key: "WPLACE_COMPLETE", desc: "Wplace.live — all free and unlockable colors" },
    { key: "ZUGHY_32", desc: "Woodland and ocean colors by Zughy" },
  ],
  "Pixel Art, Few Colors": [
    { key: "AMMO_8", desc: "Eight army greens, from black to pale yellow" },
    { key: "BERRY_NEBULA", desc: "From icy blue down to dark berry by LostInIndigo" },
    { key: "BLOODMOON21", desc: "Nothing but black and red by Ademack" },
    { key: "CURIOSITIES", desc: "Teal shadows and peach light by sukinapan" },
    { key: "DEMICHROME", desc: "Four grays with a hint of color by Space Sandwich" },
    { key: "DREAMSCAPE8", desc: "Dry grass and dusk by Kerrie Lake" },
    { key: "FUNKYFUTURE_8", desc: "Neon on deep violet by Shamaboy" },
    { key: "HOLLOW", desc: "Four cold cave tones by Poltergasm" },
    { key: "ICE_CREAM_GB", desc: "Four flavors for a handheld by Kerrie Lake" },
    { key: "KIROKAZE_GAMEBOY", desc: "Plum, sea blue and lime by Kirokaze" },
    { key: "MIDNIGHT_ABLAZE", desc: "Embers in the dark by Inkpendude" },
    { key: "MIST_GB", desc: "Brown ink and misty green by Kerrie Lake" },
    { key: "MONITOR_GLOW", desc: "Soft black and white by Polyducks" },
    { key: "NYX8", desc: "Night blue against warm sand" },
    { key: "OIL_6", desc: "Six dreamy steps from navy to cream" },
    { key: "POLLEN8", desc: "Pink, yellow and mint by Conker" },
    { key: "RUST_GOLD_8", desc: "Gold on rusted iron by Trigo Mathmancer" },
    { key: "SLSO8", desc: "Sunset over a dark sea by Luis Miguel Maldonado" },
    { key: "TWILIGHT_5", desc: "Five colors of dusk by Star" },
    { key: "WAVERATOR", desc: "A green glow from deep water by Mig Moog" },
  ],
  "Game Aesthetic": [
    { key: "ACID_DREAM", desc: "Psychedelic — electric magenta, acid green, ultraviolet" },
    { key: "BAR_11_HALL_B", desc: "Cyberpunk bartending — dark purples to neon pink" },
    { key: "DUNGEON_CRAWL", desc: "Dark fantasy torch-lit stone — amber, blood, moss" },
    { key: "FALLWELL", desc: "Red, white and blue on black, for falling down a deep well" },
    { key: "FALLWELL_FURIOUS", desc: "Cyan, magenta and orange, for a furious fall" },
    { key: "FALLWELL_GREENBOY", desc: "The same fall in the muted greens of a handheld" },
    { key: "FALLWELL_NIKAIDO", desc: "The Nikaido colors of the fall down the well" },
    { key: "FALLWELL_RGB", desc: "The fall down the well in pure red, green and blue" },
    { key: "FALLWELL_ZENNYAN", desc: "The fall down the well in pastels" },
    { key: "ICY_MOUNTAIN", desc: "Cold alpine blues with warm skin and golden accents" },
    { key: "NEON_DUSK", desc: "Vivid neon-on-dark with cyan and magenta emphasis" },
    { key: "NEON_VIOLENCE", desc: "Aggressive neons — hot pink, cyan, purple, blood red" },
    { key: "ONE_BIT", desc: "1-bit warm rendering — near-black and warm white" },
    { key: "PIXEL_NOIR", desc: "Noir pixel art — dark blues with neon red accent" },
    { key: "RETRO_KNIGHT", desc: "NES-inspired but richer — deep blues and warm golds" },
    { key: "TERRABOUND_1", desc: "Quirky RPG earth tones with pink and gold accents" },
  ],
  "PC-98": [
    { key: "PC98_DEIMOS", desc: "NEC PC-98 sci-fi palette — Mars moon atmosphere" },
    { key: "PC98_HAUNTSMAN", desc: "PC-98 horror — dark supernatural palette" },
    { key: "PC98_MAIDEN_CHERUB", desc: "PC-98 fantasy — ethereal pastels and deep tones" },
    { key: "PC98_NAIVE_VOYAGE", desc: "PC-98 adventure — warm journey colors" },
    { key: "PC98_SPACE_DEPUTIES", desc: "PC-98 space adventure — cinematic blues and oranges" },
    { key: "PC98_YUNA", desc: "PC-98 visual novel — soft warm tones" },
  ],
  "Film & Photography": [
    { key: "AUTOCHROME", desc: "Autochrome Lumière — early color photography, muted & dreamy" },
    { key: "CROSS_PROCESS", desc: "Cross-processed E6↔C41 — green shift, purple shadows" },
    { key: "CYANOTYPE", desc: "Prussian blue sun-printing process on cream paper" },
    { key: "DAGUERREOTYPE", desc: "Silver-mercury process — cool metallic tones (1839)" },
    { key: "KODACHROME", desc: "Kodachrome slide film — warm, saturated, legendary" },
    { key: "LOMOGRAPHY", desc: "Lomo — cross-processed, saturated, crushed blacks" },
    { key: "NOIR", desc: "Film noir — high-contrast grayscale with warm whites" },
    { key: "PLATINUM_PRINT", desc: "Platinum/palladium print — warm rich blacks on cream" },
    { key: "POLAROID", desc: "Faded instant film — desaturated warm with cyan shadows" },
    { key: "SEPIA", desc: "Sepia toning — 8-shade warm brown gradient" },
    { key: "TECHNICOLOR", desc: "3-strip Technicolor — oversaturated Hollywood primaries" },
  ],
  Anime: [
    {
      key: "ANIME_NINETIES_CEL",
      desc: "Hand-painted cels — warm skin, dusty blue, brick, mustard",
    },
    { key: "ANIME_SUMMER_SKY", desc: "Endless vacation — deep sky, heaped clouds, fresh leaves" },
    {
      key: "ANIME_MAGICAL_GIRL",
      desc: "Transformation scene — candy pink, violet, sparkle gold, aqua",
    },
    { key: "ANIME_NEON_CITY", desc: "Rain and holograms — ink violet, hot pink, cyan, amber" },
    { key: "ANIME_CHERRY_BLOSSOM", desc: "First day of school — petals, pale sky, soft green" },
    { key: "ANIME_GIANT_ROBOT", desc: "Hangar and hero colors — steel grays, blue, red, yellow" },
    { key: "ANIME_GOLDEN_HOUR", desc: "The walk home — orange light, plum shadows, tall grass" },
    { key: "ANIME_RAINY_STREET", desc: "Gray-green streets, wet asphalt and one red umbrella" },
  ],
  "Animated Knockoffs": [
    {
      key: "BATHHOUSE",
      desc: "Spirit bathhouse and a train over the sea — lacquer red, dusk violet, sky blue",
    },
    { key: "BIGFUZZY", desc: "Forest neighbor in the rain — bark, wet stone, camphor green-blue" },
    { key: "BROOMCOURIER", desc: "Harbor town by broom — ribbon red, bakery cream, sea blue" },
    { key: "HARVEST_MEMOIR", desc: "Country scrapbook — leaf green, cloud blue, sunflower" },
    { key: "MARINA_MANOR", desc: "Seaside mystery — mahogany, petrol blue, sanded brass" },
    { key: "SALTSPRITE", desc: "Sunlit surf — coral, deep sea teal, goldfish yellow" },
    { key: "SKYCASTLE", desc: "Floating island — ultramarine, orchid, beacon gold" },
    { key: "WOLFSHADOW", desc: "Ancient woodland — iron blue, bark brown, signal red" },
  ],
  "Art & Design": [
    { key: "ART_DECO", desc: "Roaring twenties luxury — gold, jade, lacquer, ivory" },
    { key: "ART_NOUVEAU", desc: "Organic curves era — sage, antique gold, muted rose" },
    { key: "BAUHAUS", desc: "Kandinsky color theory — geometric primaries + gray" },
    { key: "BYZANTINE", desc: "Eastern Roman mosaics — Tyrian purple, gold leaf, lapis" },
    { key: "MEMPHIS_MILANO", desc: "Memphis-Milano — Sottsass postmodern riot of color (1981)" },
    { key: "MONDRIAN", desc: "De Stijl — red, blue, yellow, black, white (1920s)" },
    { key: "POP_ART", desc: "Warhol / Lichtenstein — bold commercial primaries" },
    { key: "SOVIET_POSTER", desc: "Constructivist propaganda — bold red, black, cream, gold" },
    { key: "UKIYO_E", desc: "Japanese woodblock print — sumi, indigo, vermillion" },
  ],
  Maps: [
    {
      key: "PINK_HIGHWAYS",
      desc: "Pop map — pink motorways, yellow roads, cream land, green parks",
    },
    {
      key: "OS_POPULAR",
      desc: "Ordnance Survey touring map of the 1920s — orange contours, sienna roads, green woods",
    },
    {
      key: "OS_OLD_SERIES",
      desc: "Engraved one-inch map — black line, brown hachures, hand-laid washes",
    },
    {
      key: "LAYER_TINTS",
      desc: "Half-inch map after Bartholomew — green valleys, buff and brown hills, mauve peaks",
    },
    {
      key: "SWISS_RELIEF",
      desc: "Alpine relief in Imhof's manner — warm lit slopes, blue-gray shade, green valleys",
    },
    {
      key: "USGS_QUADRANGLE",
      desc: "American topographic sheet — brown contours, green woods, purple revisions",
    },
    {
      key: "SEA_CHART",
      desc: "Nautical chart — buff land, green tidal flats, blue shallows, magenta notes",
    },
    {
      key: "STRATA_1815",
      desc: "William Smith's hand-colored strata — chalk green, clay blue, red marl, coal",
    },
    {
      key: "FIRE_INSURANCE",
      desc: "City fire insurance atlas — pink brick, yellow timber, blue stone, gray iron",
    },
    {
      key: "MEANDER_BELT",
      desc: "River courses after Fisk — overlapping bands of rose, sage, ochre and blue",
    },
    { key: "UNDERGROUND_DIAGRAM", desc: "Transit diagram after Beck — bold line colors on white" },
  ],
  "Print Inks": [
    {
      key: "OFFSET_INKS",
      desc: "Process inks on coated paper — the four solids and their real overprints",
    },
    {
      key: "NEWSPRINT_INKS",
      desc: "Process inks on newsprint — dull solids that sink into gray paper",
    },
    {
      key: "CHROMOLITHOGRAPH",
      desc: "Victorian trade card — flesh tint, rose, gold, soft greens over buff stone",
    },
    {
      key: "ENGRAVED_STAMPS",
      desc: "Recess-printed postage stamps — carmine, ultramarine, sepia, bottle green",
    },
  ],
  "Pigments & Dyes": [
    { key: "LASCAUX", desc: "Cave wall — red and yellow ochre, manganese black, pale calcite" },
    {
      key: "EGYPTIAN_TOMB",
      desc: "Tomb painting — Egyptian blue and green, ochres, gypsum white, soot",
    },
    { key: "APELLES", desc: "The four colors of Greek painting — white, ochre, red earth, black" },
    { key: "BAYEUX_WOOL", desc: "Embroidered wool on linen — madder, woad and weld" },
    { key: "GREAT_WAVE", desc: "Hokusai's sea — Prussian blue over indigo, with buff sky" },
    {
      key: "WPA_PARKS",
      desc: "Silkscreened park posters of the 1930s — flat dusk, pine and canyon colors",
    },
  ],
  "Monochrome CRT": [
    { key: "IBM_3278", desc: "IBM 3278 terminal — specific green-on-black tone" },
    { key: "PHOSPHOR_AMBER", desc: "P3 amber phosphor — warm IBM terminal glow" },
    { key: "PHOSPHOR_GREEN", desc: "P1/P39 green phosphor — classic terminal aesthetic" },
    { key: "PHOSPHOR_WHITE", desc: "P4 blue-white phosphor — paper-white terminal" },
  ],
  Instruments: [
    { key: "NIGHT_VISION", desc: "Image intensifier — glowing greens on black" },
    { key: "RADAR", desc: "Radar scope — green sweep with yellow and red warnings" },
    { key: "THERMAL", desc: "Thermal camera — violet cold to white heat" },
    { key: "XRAY", desc: "X-ray film — cold blue shadows and white bone" },
  ],
  "Nature & Seasons": [
    { key: "AUTUMN", desc: "Fall foliage — burnt sienna, rust, maple red, gold" },
    { key: "DESERT", desc: "Arid landscape — sand, terracotta, shadow umber" },
    { key: "FOREST", desc: "Temperate forest — deep greens, bark browns, golden light" },
    { key: "OCEAN", desc: "Deep navy through teal to seafoam and sand" },
    { key: "SANDY_STONE_BEACH", desc: "Sandy shore — warm sand, stone gray, ocean teal" },
    { key: "SPRING", desc: "Cherry blossom, new leaf, dandelion, lilac" },
    { key: "SUNSET", desc: "Golden hour gradient — warm orange to deep purple" },
    { key: "WINTER", desc: "Frost and midnight — steel blue, ice, snow, slate" },
  ],
  "Print & Process": [
    { key: "BLUEPRINT", desc: "Diazo/ferro process — Prussian blue on white" },
    { key: "NEWSPRINT", desc: "Newspaper halftone — ink black and gray on yellowed paper" },
    { key: "RISOGRAPH", desc: "Riso standard ink catalog — fluorescent spot colors" },
  ],
  Decades: [
    { key: "EIGHTIES", desc: "Hot pink, electric blue, purple — neon and hairspray" },
    { key: "NINETIES", desc: "Teal, plum, chartreuse — grunge meets early web" },
    { key: "SEVENTIES", desc: "Burnt orange, harvest gold, avocado — shag carpet era" },
    { key: "Y2K", desc: "Chrome silver, digital lavender, cyber blue — millennium" },
  ],
  "1900s": [
    { key: "ENAMEL_SIGNS", desc: "Enamel shop signs — cobalt, oxblood, bottle green and cream" },
    {
      key: "MAGIC_LANTERN",
      desc: "Hand-colored lantern slides — rose, sky and moss over gray glass",
    },
  ],
  "1910s": [
    { key: "RECRUITING_POSTER", desc: "Lithographed posters — flag red, navy, khaki and buff" },
    { key: "BALLET_COSTUME", desc: "Stage sets — peacock, vermilion, saffron and violet" },
  ],
  "1920s": [
    { key: "JAZZ_AGE", desc: "Ballroom — black, gold, jade, silver and lipstick" },
    { key: "CONSTRUCTIVIST_PRINT", desc: "Two-ink posters — red and black on cheap paper" },
  ],
  "1930s": [
    {
      key: "OCEAN_LINER",
      desc: "Liner posters — black hull, red funnel, pale blue sky and green sea",
    },
    { key: "DEPRESSION_GLASS", desc: "Pressed glass — pale pink, green, amber and cobalt" },
  ],
  "1940s": [
    { key: "PULP_COVER", desc: "Newsstand covers — lurid red, yellow and teal over deep shadow" },
    { key: "WARTIME_UTILITY", desc: "Rationing — olive drab, air force blue, brick and putty" },
  ],
  "1950s": [
    { key: "DINER", desc: "Chrome diner — cherry, turquoise, butter and checkerboard" },
    { key: "ATOMIC_KITCHEN", desc: "Kitchen laminate — aqua, coral, chartreuse and charcoal" },
  ],
  "1960s": [
    { key: "FILLMORE_POSTER", desc: "Vibrating ink — hot red against blue, green and orange" },
    { key: "MOD", desc: "Carnaby Street — black, white, scarlet, cobalt and sunflower" },
  ],
  "1970s": [
    { key: "SUPERGRAPHIC", desc: "Wall stripes — chocolate, rust, orange, gold and cream" },
    { key: "DISCO", desc: "Mirror ball — magenta, amber, violet and silver in the dark" },
  ],
  "1980s": [
    { key: "NEON_MAP", desc: "Neon map — hot pink streets and cyan water on violet black" },
    { key: "BEACH_HOTEL", desc: "Beachfront hotels — flamingo, turquoise, mint and lemon stucco" },
    {
      key: "LASER_PORTRAIT",
      desc: "School photo with lasers — violet haze, magenta and cyan beams",
    },
    { key: "CASSETTE_LABELS", desc: "Blank tapes — cream, brown, red and orange stripes on black" },
    {
      key: "AEROBICS_TAPE",
      desc: "Workout video — leotard pink, violet, aqua and headband yellow",
    },
  ],
  "1990s": [
    { key: "PAPER_CUP", desc: "Waxed cup — teal brush, purple scribble, white" },
    {
      key: "ARCADE_CARPET",
      desc: "Bowling alley floor — fluorescent shapes under ultraviolet light",
    },
    { key: "RAVE_FLYER", desc: "Acid house flyer — smiley yellow, orange and fluorescent green" },
    { key: "CARTOON_SLIME", desc: "Cable cartoons — slime green, orange, purple and teal" },
    { key: "WINDBREAKER", desc: "Shell suit — jade, purple, magenta and royal blue nylon" },
    { key: "COFFEEHOUSE", desc: "Coffee bar mural — terracotta, mustard, olive and plum woodcut" },
    { key: "BEIGE_BOX", desc: "Home computer — aging beige plastic, gray keys and a green light" },
    { key: "SOFT_CLUB", desc: "Late nineties lounge — cool cyan, mist, steel and lime light" },
  ],
  "2000s": [
    { key: "GLOSSY_AERO", desc: "Glass and nature — sky, water, fresh grass and white shine" },
    {
      key: "FRUIT_PLASTIC",
      desc: "Clear plastic computers — blueberry, grape, tangerine, lime and strawberry",
    },
    {
      key: "SILHOUETTE_POSTERS",
      desc: "Music player posters — lime, pink, yellow and cyan behind black",
    },
    { key: "FLIP_PHONE", desc: "Rhinestones — hot pink, baby pink, silver and gold on black" },
    { key: "WEB_BADGES", desc: "Rounded buttons — orange, lime, sky and pink with soft gray" },
    { key: "SCENE_PROFILE", desc: "Profile page — black, neon pink, lime and electric blue" },
  ],
  "2010s": [
    { key: "FLAT_INTERFACE", desc: "Flat buttons — turquoise, sky, amethyst, sunflower and coral" },
    { key: "MILLENNIAL_PINK", desc: "Lifestyle brand — dusty pink, sage, terracotta and marble" },
  ],
  "2020s": [
    { key: "GRAINY_GRADIENT", desc: "Blurred color fields — ultraviolet, coral, peach and ice" },
    {
      key: "DOPAMINE_DRESSING",
      desc: "Loud on purpose — fuchsia, tangerine, cobalt, lime and lilac",
    },
  ],
  "Regional & Cultural": [
    { key: "ABORIGINAL", desc: "Australian ochre palette — earth pigments on bark" },
    { key: "CHINESE_PORCELAIN", desc: "Ming dynasty blue-and-white — cobalt under clear glaze" },
    { key: "KINTSUGI", desc: "Japanese gold-repair — beauty in broken ceramics" },
    { key: "MAYAN", desc: "Mesoamerican — Maya blue, jade, cinnabar, obsidian" },
    { key: "MOROCCAN", desc: "Zellige tile — cobalt, saffron, terracotta, emerald" },
    { key: "NORDIC", desc: "Scandinavian winter — fjords, birch white, lingonberry" },
    {
      key: "PERSIAN_MINIATURE",
      desc: "Manuscript illumination — lapis, turquoise, gold, vermillion",
    },
    { key: "WABI_SABI", desc: "Imperfect beauty — weathered wood, moss, aged clay" },
  ],
  "Weather & Atmosphere": [
    { key: "AURORA", desc: "Northern lights — electric green, cyan, magenta curtains" },
    { key: "FOG", desc: "Coastal fog — low contrast, desaturated, muted" },
    { key: "RAINBOW", desc: "Full spectrum ROYGBIV — 7 pure hues" },
    { key: "STORM", desc: "Thunderstorm — charcoal clouds, lightning white, rain teal" },
    { key: "VOLCANIC", desc: "Lava and basalt — obsidian, bright orange, ash" },
  ],
  "Food & Organic": [
    { key: "CANDY", desc: "Confectionery brights — cherry, bubblegum, lime, grape" },
    { key: "COFFEE", desc: "Espresso to latte — dark roast through milk foam" },
    { key: "SPICE", desc: "Spice rack — turmeric, paprika, cinnamon, cardamom" },
    { key: "WINE", desc: "Bordeaux to champagne — deep reds through rosé" },
  ],
  "Architecture & Interior": [
    { key: "MID_CENTURY", desc: "Mid-century modern — teak, mustard, olive, burnt orange" },
    { key: "TERRACOTTA", desc: "Mediterranean clay — warm earth to whitewash" },
    { key: "ZEN_GARDEN", desc: "Raked gravel, moss, wet stone, bamboo, pond" },
  ],
  "Digital & Interface": [
    {
      key: "DOS_NAVIGATOR",
      desc: "Norton Commander — blue background, cyan text, yellow highlight",
    },
    { key: "WIN95", desc: "Windows 95/98 — desktop teal, title bar blue, button gray" },
    { key: "WORKBENCH", desc: "Amiga Workbench 1.x — blue, white, black, orange" },
  ],
  "Textile & Fashion": [
    { key: "DENIM", desc: "Indigo gradient — raw indigo through bleached white" },
    { key: "TARTAN", desc: "Royal Stewart tartan — deep red, navy, green plaid" },
    { key: "TIE_DYE", desc: "Spiral tie-dye — saturated spectrum on white cotton" },
  ],
  "Space & Astronomy": [
    { key: "MARS", desc: "Red planet — rust soil, butterscotch sky, basalt" },
    { key: "NEBULA", desc: "Hubble-inspired emission nebula — hydrogen, sulfur, oxygen" },
  ],
  "Gemstones & Minerals": [
    { key: "GEMSTONE", desc: "Precious stones — ruby, sapphire, emerald, amethyst, topaz" },
    { key: "PATINA", desc: "Oxidized copper — dark bronze through verdigris to green" },
  ],
  "Material & Texture": [
    { key: "MARBLE", desc: "White marble — veins of warm gray on cool white" },
    { key: "NEON_SIGN", desc: "Gas-tube neon on night sky — red, blue, pink, green" },
    { key: "RUST", desc: "Iron oxidation — deep oxide to bare metal" },
    { key: "STAINED_GLASS", desc: "Leaded glass — ruby, cobalt, amber, emerald on black" },
  ],
  Music: [
    { key: "GRUNGE", desc: "Seattle flannel — dirty brown, khaki, army green, washed out" },
    { key: "JAZZ", desc: "Smoky club — deep purple, brass gold, velvet red" },
    { key: "REGGAE", desc: "Roots colors — red, gold, green on black" },
  ],
  "Signage & Safety": [
    { key: "HIGHWAY_SIGN", desc: "Road signage — reflective green, warning yellow, stop red" },
    { key: "SAFETY", desc: "OSHA/ISO safety — danger red, caution yellow, info blue" },
  ],
  "Modern Aesthetic": [
    { key: "CYBERPUNK", desc: "Neon-on-dark — cyan, magenta, matrix green, yellow" },
    { key: "PASTEL", desc: "Soft kawaii — baby pink, peach, mint, lavender" },
    { key: "SYNTHWAVE", desc: "Outrun — hot magenta, electric cyan, grid yellow on purple" },
    { key: "VAPORWAVE", desc: "Seapunk vaporwave — pastel pinks, purples, blues on black" },
    { key: "WIREDSOUND", desc: "Fauux neocities — pink, black, tan minimalism" },
  ],
};

const getPaletteSignature = (colors?: number[][] | null) =>
  Array.isArray(colors) ? JSON.stringify(colors) : "";

export const findMatchingThemeKey = (colors?: number[][] | null, preferred?: unknown) => {
  const signature = getPaletteSignature(colors);
  if (!signature) return null;

  if (
    typeof preferred === "string" &&
    Object.prototype.hasOwnProperty.call(ARCHIVED_THEMES, preferred) &&
    getPaletteSignature(THEMES[preferred]) === signature
  )
    return preferred;
  for (const [key, palette] of Object.entries(THEMES)) {
    if (getPaletteSignature(palette) === signature) {
      return key;
    }
  }

  return (
    Object.keys(ARCHIVED_THEMES).find((key) => getPaletteSignature(THEMES[key]) === signature) ??
    null
  );
};

export const getThemeDescription = (themeKey: string) => {
  for (const entries of Object.values(THEME_CATEGORIES)) {
    const match = entries.find((entry) => entry.key === themeKey);
    if (match) return match.desc;
  }

  return ARCHIVED_THEMES[themeKey]?.desc ?? null;
};

const optionTypes = {
  palette: {
    type: COLOR_ARRAY,
    default: THEMES.CGA,
  },
  colorDistanceAlgorithm: COLOR_DISTANCE_ALGORITHM,
};

const defaults = {
  colors: optionTypes.palette.default,
  colorDistanceAlgorithm: optionTypes.colorDistanceAlgorithm.default,
};

type UserPaletteOptions = typeof defaults & {
  _wasmAcceleration?: boolean;
};

const getColor = (color: number[], options: UserPaletteOptions = defaults): number[] => {
  const { colors } = options;
  const colorDistanceAlgorithm = options.colorDistanceAlgorithm || defaults.colorDistanceAlgorithm;

  if (!colors) {
    return color;
  }

  // WASM precomputed Lab path — palette Lab is cached, only pixel is converted per call.
  // Used for per-pixel matching (error diffusion) when Lab is selected.
  if (
    colorDistanceAlgorithm === LAB_NEAREST &&
    (options as { _wasmAcceleration?: boolean })._wasmAcceleration
  ) {
    const idx = wasmNearestLabPrecomputed(color, colors);
    return colors[idx];
  }

  let min: number[] | null = null;
  let minDistance = 0;

  colors.forEach((pc: number[]) => {
    const distance = colorDistance(pc, color, colorDistanceAlgorithm);

    if (min === null) {
      min = pc;
      minDistance = distance;
    } else if (distance < minDistance) {
      min = pc;
      minDistance = distance;
    }
  });

  return !min ? color : min;
};

const user: PaletteDefinition<typeof defaults> = {
  name: "User/Adaptive",
  getColor,
  options: defaults,
  optionTypes,
  defaults,
};

export default user;

export const createPalette = (colors: number[][]) => ({
  ...user,
  options: { ...user.options, colors, defaults: colors },
});
