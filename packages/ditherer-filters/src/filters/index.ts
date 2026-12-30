import { opticalTrails, fallingSand, beatSlicer } from "./kinetic";
import { edgeDither, clusterQuantize, paletteOptimizer } from "./pixelCraft";
import { archivedCatalog } from "./archived";
import * as palettes from "../palettes/index";
import { THEMES } from "../palettes/user";
import {
  hasTemporalBehavior,
  type FilterDefinition,
  type FilterHistory,
  type FilterListEntry,
} from "./types";

import noop from "./noop";
import binarize from "./binarize";
import channelSeparation from "./channelSeparation";
import jitter from "./jitter";
import vhs from "./vhs";
import vhsNtsc from "./vhsNtsc";
import palSecam from "./palSecam";
import apolloSstv from "./apolloSstv";
import appleIihgr from "./appleIihgr";
import zxSpectrum from "./zxSpectrum";
import amigaHam6 from "./amigaHam6";
import pxl2000 from "./pxl2000";
import bairdTelevisor from "./bairdTelevisor";
import cgaComposite from "./cgaComposite";
import platoPlasma from "./platoPlasma";
import dlpColorWheel from "./dlpColorWheel";
import transform from "./transform";
import chromaKey from "./chromaKey";
import strobe from "./strobe";
import customShader from "./customShader";
import program from "./program";
import brightnessContrast from "./brightnessContrast";
import convolve, { LAPLACIAN_3X3 } from "./convolve";
import grayscale from "./grayscale";
import pixelate from "./pixelate";
import pixelsort from "./pixelsort";
import glitchblob from "./glitchblob";
import halftone from "./halftone";
import invert from "./invert";
import nCandidateDither from "./nCandidateDither";
import ordered from "./ordered";
import relight from "./relight";
import normalMap from "./normalMap";
import depthMap from "./depthMap";
import stableDither from "./stableDither";
import quantize from "./quantize";
import random from "./random";
import riemersma from "./riemersma";
import scanline from "./scanline";
import rgbStripe from "./rgbstripe";
import crtDegauss from "./crtDegauss";
import solarize from "./solarize";
import posterize from "./posterize";
import chromaticAberration from "./chromaticAberration";
import bloom from "./bloom";
import orton from "./orton";
import halation from "./halation";
import colorShift from "./colorShift";
import bitCrush from "./bitCrush";
import bitplaneDropout from "./bitplaneDropout";
import displace from "./displace";
import voronoi from "./voronoi";
import ascii from "./ascii";
import kuwahara from "./kuwahara";
import histogramEqualization from "./histogramEqualization";
import duotone from "./duotone";
import wave from "./wave";
import colorBalance from "./colorBalance";
import animeColorGrade from "./animeColorGrade";
import animeInkLines from "./animeInkLines";
import animeRimLight from "./animeRimLight";
import atmosphericHaze from "./atmosphericHaze";
import animeSky from "./animeSky";
import foliageSimplifier from "./foliageSimplifier";
import animeToneBands from "./animeToneBands";
import lensDistortion from "./lensDistortion";
import triangleDither from "./triangleDither";
import anisotropicDiffusion from "./anisotropicDiffusion";
import kmeans from "./kmeans";
import mavicaFd7 from "./mavicaFd7";
import eink from "./eink";
import gameboyCamera from "./gameboyCamera";
import vectorDisplay from "./vectorDisplay";
import vectorscope from "./vectorscope";
import blackGlassVectorscope from "./blackGlassVectorscope";
import oscilloscope from "./oscilloscope";
import teletext from "./teletext";
import datamosh from "./datamosh";
import thermalCamera from "./thermalCamera";
import nightVision from "./nightVision";
import projectionFilm from "./projectionFilm";
import polaroid from "./polaroid";
import nokiaLcd from "./nokiaLcd";
import deepFry from "./deepFry";
import ultrasound from "./ultrasound";
import contourLines from "./contourLines";
import delaunay from "./delaunay";
import lightLeak from "./lightLeak";
import mezzotint from "./mezzotint";
import contourMap from "./contourMap";
import filmBurn from "./filmBurn";
import glitchBlocks from "./glitchBlocks";
import colorHalftoneSeparate from "./colorHalftoneSeparate";
import colorThreshold from "./colorThreshold";
import grainMerge from "./grainMerge";
import smoothPosterize from "./smoothPosterize";
import flowField from "./flowField";
import lensFlare from "./lensFlare";
import dodgeBurn from "./dodgeBurn";
import smudge from "./smudge";
import ditherGradient from "./ditherGradient";
import rotate from "./rotate";
import flip from "./flip";
import clahe from "./clahe";
import scale2x from "./scale2x";
import medianFilter from "./medianFilter";
import spectrogram from "./spectrogram";
import fftBandpass from "./fftBandpass";
import fftPhaseScramble from "./fftPhaseScramble";
import fftRadialNotch from "./fftRadialNotch";
import fftSpectralGate from "./fftSpectralGate";
import fftMagnitudePlot from "./fftMagnitudePlot";
import fftPhasePlot from "./fftPhasePlot";
import fftButterflyPlot from "./fftButterflyPlot";
import fftDephase from "./fftDephase";
import fftAngularWedge from "./fftAngularWedge";
import fftComponentPlot from "./fftComponentPlot";
import fftPhaseOnly from "./fftPhaseOnly";
import fftHomomorphic from "./fftHomomorphic";
import fftRadialProfile from "./fftRadialProfile";
import fftCepstrum from "./fftCepstrum";
import fftPolarHeatmap from "./fftPolarHeatmap";
import fftDeconvolve from "./fftDeconvolve";
import deband from "./deband";
import bilateralBlur from "./bilateralBlur";
import bokeh from "./bokeh";
import morphology from "./morphology";
import cellularAutomata from "./cellularAutomata";
import displacementMapXY from "./displacementMapXY";
import pinch from "./pinch";
import turbulence from "./turbulence";
import lineArt from "./lineArt";
import engraving from "./engraving";
import infrared from "./infrared";
import lcdDisplay from "./lcdDisplay";
import risographMulti from "./risographMulti";
import newspaper from "./newspaper";
import faxMachine from "./faxMachine";
import photocopier from "./photocopier";
import daguerreotype from "./daguerreotype";
import digicamFlash from "./digicamFlash";
import lenticular from "./lenticular";
import thermalPrinter from "./thermalPrinter";
import dataBend from "./dataBend";
import crcStripeReject from "./crcStripeReject";
import interlaceTear from "./interlaceTear";
import pixelScatter from "./pixelScatter";
import stipple from "./stipple";
import mosaicTile from "./mosaicTile";
import pencilSketch from "./pencilSketch";
import popArt from "./popArt";
import channelMixer from "./channelMixer";
import ripple from "./ripple";
import spherize from "./spherize";
import stretch from "./stretch";
import matrixRain from "./matrixRain";
import dotMatrix from "./dotMatrix";
import flipDotDisplay from "./flipDotDisplay";
import liquify from "./liquify";
import cmykHalftone from "./cmykHalftone";
import thresholdMap from "./thresholdMap";
import pixelDrift from "./pixelDrift";
import woodcut from "./woodcut";
import analogStatic from "./analogStatic";
import chromaticPosterize from "./chromaticPosterize";
import noiseGenerator from "./noiseGenerator";
import blend from "./blend";
import levels from "./levels";
import radialBlur from "./radialBlur";
import fractal from "./fractal";
import gaussianBlur from "./gaussianBlur";
import motionBlur from "./motionBlur";
import filmGrain from "./filmGrain";
import edgeGlow from "./edgeGlow";
import tiltShift from "./tiltShift";
import posterizeEdges from "./posterizeEdges";
import vignette from "./vignette";
import gradientMap from "./gradientMap";
import mirror from "./mirror";
import swirl from "./swirl";
import crosshatch from "./crosshatch";
import scanLineShift from "./scanLineShift";
import sharpen from "./sharpen";
import emboss from "./emboss";
import cameraShake from "./cameraShake";
import rhythmicWobble from "./rhythmicWobble";
import sepia from "./sepia";
import oilPainting from "./oilPainting";
import stainedGlass from "./stainedGlass";
import jpegArtifact from "./jpegArtifact";
import zigzag from "./zigzag";
import scanlineWarp from "./scanlineWarp";
import posterizeDither from "./posterizeDither";
import edgeTrace from "./edgeTrace";
import colorGradientNoise from "./colorGradientNoise";
import vintageTV from "./vintageTV";
import abaBounce from "./abaBounce";
import abaGhost from "./abaGhost";
import abaRebound from "./abaRebound";
import flicker from "./flicker";
import motionDetect from "./motionDetect";
import longExposure from "./longExposure";
import delay from "./delay";
import pictureInPicture from "./pictureInPicture";
import temporalEdge from "./temporalEdge";
import phosphorDecay from "./phosphorDecay";
import videoFeedback from "./videoFeedback";
import infiniteCallWindows from "./infiniteCallWindows";
import freezeFrameGlitch from "./freezeFrameGlitch";
import backgroundSubtraction from "./backgroundSubtraction";
import slitScan from "./slitScan";
import wakeTurbulence from "./wakeTurbulence";
import chronophotography from "./chronophotography";
import afterImage from "./afterImage";
import timeMosaic from "./timeMosaic";
import temporalColorCycle from "./temporalColorCycle";
import temporalPosterHold from "./temporalPosterHold";
import temporalInkDrying from "./temporalInkDrying";
import temporalRelief from "./temporalRelief";
import keyframeSmear from "./keyframeSmear";
import motionPixelate from "./motionPixelate";
import polarTransform from "./polarTransform";
import anaglyph from "./anaglyph";
import hexPixelate from "./hexPixelate";
import pixelOutline from "./pixelOutline";
import lumaMatte from "./lumaMatte";
import stamp from "./stamp";
import stopMotion from "./stopMotion";
import toon from "./toon";
import inkBleed from "./inkBleed";
import sumiE from "./sumiE";
import lut from "./lut";
import paperTexture from "./paperTexture";
import curves from "./curves";
import mode7 from "./mode7";
import trianglePixelate from "./trianglePixelate";
import halftoneLine from "./halftoneLine";
import crossStitch from "./crossStitch";
import echoCombiner from "./echoCombiner";
import timeWarpDisplacement from "./timeWarpDisplacement";
import povBands from "./povBands";
import medianCut from "./medianCut";
import duplexPrint from "./duplexPrint";
import motionVectors from "./motionVectors";
import screenPrint from "./screenPrint";
import reliefMap from "./reliefMap";
import facet from "./facet";
import paletteMapper from "./paletteMapper";
import paletteIndexDrift from "./paletteIndexDrift";
import isometricExtrude from "./isometricExtrude";
import octreeQuantize from "./octreeQuantize";
import frequencyFilter from "./frequencyFilter";
import metadataMismatchDecode from "./metadataMismatchDecode";
import temporalMedian from "./temporalMedian";
import temporalAA from "./temporalAA";
import mobius from "./mobius";
import droste from "./droste";
import anamorphicCylinder from "./anamorphicCylinder";
import wallpaperTiling from "./wallpaperTiling";
import quasicrystalMosaic from "./quasicrystalMosaic";
import cyanotype from "./cyanotype";
import suminagashiMarbling from "./suminagashiMarbling";
import sdfStylize from "./sdfStylize";
import sdfBooleanSculpt from "./sdfBooleanSculpt";
import sdfMedialAxis from "./sdfMedialAxis";
import sdfFlowWarp from "./sdfFlowWarp";
import caustics from "./caustics";
import reactionDiffusion from "./reactionDiffusion";
import stableFluids from "./stableFluids";
import lic from "./lic";
import flowCrosshatch from "./flowCrosshatch";
import fractalFlame from "./fractalFlame";
import rollingShutter from "./rollingShutter";
import bayerSensor from "./bayerSensor";
import ccdChargeSmear from "./ccdChargeSmear";
import moireAliasing from "./moireAliasing";
import schlierenOptics from "./schlierenOptics";
import xray from "./xray";
import scanningElectronMicrograph from "./scanningElectronMicrograph";
import radarPpi from "./radarPpi";
import laserSpeckleProjector from "./laserSpeckleProjector";
import waveletCodec from "./waveletCodec";
import refractiveGlass from "./refractiveGlass";
import cameraMonitor from "./cameraMonitor";
import heightfieldRaymarch from "./heightfieldRaymarch";
import silhouetteExtrusion from "./silhouetteExtrusion";
import voxelLandscape from "./voxelLandscape";
import liquidGlass from "./liquidGlass";
import glassSurface from "./glassSurface";
import reliefReflections from "./reliefReflections";
import volumetricLight from "./volumetricLight";
import sdfMelt from "./sdfMelt";
import fractalPortal from "./fractalPortal";
import pathTracedDiorama from "./pathTracedDiorama";
import luminanceCaverns from "./luminanceCaverns";
import blackHoleLens from "./blackHoleLens";
import thinFilmIridescence from "./thinFilmIridescence";
import subsurfaceWax from "./subsurfaceWax";
import coneTracedAO from "./coneTracedAO";
import chromaticPrismTracer from "./chromaticPrismTracer";
import portalHall from "./portalHall";
import imageFossil from "./imageFossil";
import volumetricCloudSculpture from "./volumetricCloudSculpture";
import raymarchedMaze from "./raymarchedMaze";
import toyBricks from "./toyBricks";
import knitted from "./knitted";
import wovenCloth from "./wovenCloth";
import sequins from "./sequins";
import pinArt from "./pinArt";
import perforatedMetal from "./perforatedMetal";
import layeredPaper from "./layeredPaper";
import guilloche from "./guilloche";
import spiralLine from "./spiralLine";
import truchetTiles from "./truchetTiles";
import sevenSegment from "./sevenSegment";
import autostereogram from "./autostereogram";
import chladniPlate from "./chladniPlate";
import ironFilings from "./ironFilings";
import rakedSand from "./rakedSand";
import rainOnGlass from "./rainOnGlass";
import frost from "./frost";
import kintsugi from "./kintsugi";
import colorEpaper from "./colorEpaper";
import plasmaDisplay from "./plasmaDisplay";
import splitFlap from "./splitFlap";
import technicolor from "./technicolor";
import ledWall from "./ledWall";
import slideProjector from "./slideProjector";
import speedLines from "./speedLines";
import mangaPage from "./mangaPage";
import animeSparkles from "./animeSparkles";
import flutedGlass from "./flutedGlass";
import heatHaze from "./heatHaze";
import ocean from "./ocean";
import fire from "./fire";
import volumetricClouds from "./volumetricClouds";
import rollingFog from "./rollingFog";
import thunderstorm from "./thunderstorm";
import aurora from "./aurora";
import snowfall from "./snowfall";
import underwater from "./underwater";
import printGallery from "./printGallery";
import pageCurl from "./pageCurl";
import macroblockSmear from "./macroblockSmear";
import stencilSpray from "./stencilSpray";
import ferrofluid from "./ferrofluid";
import handheldLcd from "./handheldLcd";
import pinholeCamera from "./pinholeCamera";
import linocut from "./linocut";
import surveyMap from "./surveyMap";
import autochrome from "./autochrome";
import filmStock from "./filmStock";
import ccdCamera from "./ccdCamera";
import wetPlate from "./wetPlate";
import twoColorCinema from "./twoColorCinema";
import storageTube from "./storageTube";
import eventCamera from "./eventCamera";
import satelliteRadar from "./satelliteRadar";
import cityMap from "./cityMap";
import retroPattern from "./retroPattern";
import finePrint from "./finePrint";
import byzantineMosaic from "./byzantineMosaic";
import neoplasticGrid from "./neoplasticGrid";
import foldedPoster from "./foldedPoster";
import brokenScreen from "./brokenScreen";
import hologram from "./hologram";
import circuitBoard from "./circuitBoard";
import mirrorBall from "./mirrorBall";
import crayon from "./crayon";
import fresco from "./fresco";
import goldLeaf from "./goldLeaf";
import ukiyoE from "./ukiyoE";
import cubist from "./cubist";
import softPastel from "./softPastel";
import pointillism from "./pointillism";
import watercolor from "./watercolor";
import starrySwirls from "./starrySwirls";
import impasto from "./impasto";
import brushStrokes from "./brushStrokes";
import bubbleWrap from "./bubbleWrap";
import chalkboard from "./chalkboard";
import {
  atkinson,
  burkes,
  floydSteinberg,
  falseFloydSteinberg,
  sierra,
  sierra2,
  sierraLite,
  stucki,
  jarvis,
  horizontalStripe,
  verticalStripe,
} from "./errorDiffusing";

export { default as noop } from "./noop";
export { default as channelSeparation } from "./channelSeparation";
export { default as jitter } from "./jitter";
export { default as vhs } from "./vhs";
export { default as vhsNtsc } from "./vhsNtsc";
export { default as palSecam } from "./palSecam";
export { default as apolloSstv } from "./apolloSstv";
export { default as appleIihgr } from "./appleIihgr";
export { default as zxSpectrum } from "./zxSpectrum";
export { default as amigaHam6 } from "./amigaHam6";
export { default as pxl2000 } from "./pxl2000";
export { default as bairdTelevisor } from "./bairdTelevisor";
export { default as cgaComposite } from "./cgaComposite";
export { default as platoPlasma } from "./platoPlasma";
export { default as dlpColorWheel } from "./dlpColorWheel";
export { default as binarize } from "./binarize";
export { transform, chromaKey, strobe };
export {
  default as customShader,
  examples as shaderExamples,
  knobLabels,
  fragment as shaderFragment,
  shaderHelp,
} from "./customShader";
export { default as program } from "./program";
export { default as brightnessContrast } from "./brightnessContrast";
export { default as convolve } from "./convolve";
export { default as grayscale } from "./grayscale";
export { default as pixelate } from "./pixelate";
export { default as pixelsort } from "./pixelsort";
export { default as glitchblob } from "./glitchblob";
export { default as halftone } from "./halftone";
export { default as invert } from "./invert";
export { default as nCandidateDither } from "./nCandidateDither";
export { default as ordered } from "./ordered";
export { default as relight } from "./relight";
export { default as normalMap } from "./normalMap";
export { default as depthMap } from "./depthMap";
export { default as stableDither } from "./stableDither";
export { default as quantize } from "./quantize";
export { default as scanline } from "./scanline";
export { default as rgbStripe } from "./rgbstripe";
export { default as crtDegauss } from "./crtDegauss";
export { default as solarize } from "./solarize";
export { default as posterize } from "./posterize";
export { default as chromaticAberration } from "./chromaticAberration";
export { default as bloom } from "./bloom";
export { default as bokeh } from "./bokeh";
export { default as gaussianBlur } from "./gaussianBlur";
export { default as oilPainting } from "./oilPainting";
export { default as colorShift } from "./colorShift";
export { default as bitCrush } from "./bitCrush";
export { default as bitplaneDropout } from "./bitplaneDropout";
export { default as displace } from "./displace";
export { default as voronoi } from "./voronoi";
export { default as ascii } from "./ascii";
export { default as kuwahara } from "./kuwahara";
export { default as histogramEqualization } from "./histogramEqualization";
export { default as duotone } from "./duotone";
export { default as wave } from "./wave";
export { default as colorBalance } from "./colorBalance";
export { default as lensDistortion } from "./lensDistortion";
export { default as triangleDither } from "./triangleDither";
export { default as anisotropicDiffusion } from "./anisotropicDiffusion";
export { default as kmeans } from "./kmeans";
export { default as mavicaFd7 } from "./mavicaFd7";
export { default as digicamFlash } from "./digicamFlash";
export { default as gameboyCamera } from "./gameboyCamera";
export { default as teletext } from "./teletext";
export { default as datamosh } from "./datamosh";
export { default as zigzag } from "./zigzag";
export { default as cameraShake } from "./cameraShake";
export { default as rhythmicWobble } from "./rhythmicWobble";
export { default as scanlineWarp } from "./scanlineWarp";
export { default as posterizeDither } from "./posterizeDither";
export { default as edgeTrace } from "./edgeTrace";
export { default as colorGradientNoise } from "./colorGradientNoise";
export { default as vintageTV } from "./vintageTV";
export { default as abaBounce } from "./abaBounce";
export { default as abaGhost } from "./abaGhost";
export { default as abaRebound } from "./abaRebound";
export { default as flicker } from "./flicker";
export { default as polarTransform } from "./polarTransform";
export { default as anaglyph } from "./anaglyph";
export { default as hexPixelate } from "./hexPixelate";
export { default as pixelOutline } from "./pixelOutline";
export { default as lumaMatte } from "./lumaMatte";
export { default as stamp } from "./stamp";
export { default as stopMotion } from "./stopMotion";
export { default as toon } from "./toon";
export { default as inkBleed } from "./inkBleed";
export { default as curves } from "./curves";
export { default as mode7 } from "./mode7";
export { default as trianglePixelate } from "./trianglePixelate";
export { default as halftoneLine } from "./halftoneLine";
export { default as crossStitch } from "./crossStitch";
export { default as echoCombiner } from "./echoCombiner";
export { default as timeWarpDisplacement } from "./timeWarpDisplacement";
export { default as povBands } from "./povBands";
export { default as medianCut } from "./medianCut";
export { default as duplexPrint } from "./duplexPrint";
export { default as motionVectors } from "./motionVectors";
export { default as screenPrint } from "./screenPrint";
export { default as reliefMap } from "./reliefMap";
export { default as facet } from "./facet";
export { default as paletteMapper } from "./paletteMapper";
export { default as isometricExtrude } from "./isometricExtrude";
export { default as octreeQuantize } from "./octreeQuantize";
export { default as frequencyFilter } from "./frequencyFilter";
export { default as paletteIndexDrift } from "./paletteIndexDrift";
export { default as metadataMismatchDecode } from "./metadataMismatchDecode";
export { default as crcStripeReject } from "./crcStripeReject";
export { default as infiniteCallWindows } from "./infiniteCallWindows";
export { default as flipDotDisplay } from "./flipDotDisplay";
export { default as temporalMedian } from "./temporalMedian";
export { default as temporalAA } from "./temporalAA";
export { default as mobius } from "./mobius";
export { default as droste } from "./droste";
export { default as anamorphicCylinder } from "./anamorphicCylinder";
export { default as wallpaperTiling } from "./wallpaperTiling";
export { default as quasicrystalMosaic } from "./quasicrystalMosaic";
export { default as cyanotype } from "./cyanotype";
export { default as suminagashiMarbling } from "./suminagashiMarbling";
export { default as sdfStylize } from "./sdfStylize";
export { default as sdfBooleanSculpt } from "./sdfBooleanSculpt";
export { default as sdfMedialAxis } from "./sdfMedialAxis";
export { default as sdfFlowWarp } from "./sdfFlowWarp";
export { default as caustics } from "./caustics";
export { default as reactionDiffusion } from "./reactionDiffusion";
export { default as stableFluids } from "./stableFluids";
export { default as lic } from "./lic";
export { default as flowCrosshatch } from "./flowCrosshatch";
export { default as fractalFlame } from "./fractalFlame";
export { default as rollingShutter } from "./rollingShutter";
export { default as bayerSensor } from "./bayerSensor";
export { default as ccdChargeSmear } from "./ccdChargeSmear";
export { default as moireAliasing } from "./moireAliasing";
export { default as schlierenOptics } from "./schlierenOptics";
export { default as laserSpeckleProjector } from "./laserSpeckleProjector";
export { default as waveletCodec } from "./waveletCodec";
export { default as refractiveGlass } from "./refractiveGlass";
export { default as cameraMonitor } from "./cameraMonitor";
export { default as heightfieldRaymarch } from "./heightfieldRaymarch";
export { default as silhouetteExtrusion } from "./silhouetteExtrusion";
export { default as voxelLandscape } from "./voxelLandscape";
export { default as liquidGlass } from "./liquidGlass";
export { default as vectorDisplay } from "./vectorDisplay";
export { default as vectorscope } from "./vectorscope";
export { default as blackGlassVectorscope } from "./blackGlassVectorscope";
export { default as glassSurface } from "./glassSurface";
export { default as reliefReflections } from "./reliefReflections";
export { default as volumetricLight } from "./volumetricLight";
export { default as sdfMelt } from "./sdfMelt";
export { default as fractalPortal } from "./fractalPortal";
export { default as pathTracedDiorama } from "./pathTracedDiorama";
export { default as luminanceCaverns } from "./luminanceCaverns";
export { default as blackHoleLens } from "./blackHoleLens";
export { default as thinFilmIridescence } from "./thinFilmIridescence";
export { default as subsurfaceWax } from "./subsurfaceWax";
export { default as coneTracedAO } from "./coneTracedAO";
export { default as chromaticPrismTracer } from "./chromaticPrismTracer";
export { default as portalHall } from "./portalHall";
export { default as imageFossil } from "./imageFossil";
export { default as volumetricCloudSculpture } from "./volumetricCloudSculpture";
export { default as raymarchedMaze } from "./raymarchedMaze";
export { default as toyBricks } from "./toyBricks";
export { default as knitted } from "./knitted";
export { default as wovenCloth } from "./wovenCloth";
export { default as sequins } from "./sequins";
export { default as pinArt } from "./pinArt";
export { default as perforatedMetal } from "./perforatedMetal";
export { default as layeredPaper } from "./layeredPaper";
export { default as guilloche } from "./guilloche";
export { default as spiralLine } from "./spiralLine";
export { default as truchetTiles } from "./truchetTiles";
export { default as sevenSegment } from "./sevenSegment";
export { default as autostereogram } from "./autostereogram";
export { default as chladniPlate } from "./chladniPlate";
export { default as ironFilings } from "./ironFilings";
export { default as rakedSand } from "./rakedSand";
export { default as rainOnGlass } from "./rainOnGlass";
export { default as frost } from "./frost";
export { default as kintsugi } from "./kintsugi";
export { default as colorEpaper } from "./colorEpaper";
export { default as plasmaDisplay } from "./plasmaDisplay";
export { default as splitFlap } from "./splitFlap";
export { default as technicolor } from "./technicolor";
export { default as ledWall } from "./ledWall";
export { default as slideProjector } from "./slideProjector";
export { default as speedLines } from "./speedLines";
export { default as mangaPage } from "./mangaPage";
export { default as animeSparkles } from "./animeSparkles";
export { default as flutedGlass } from "./flutedGlass";
export { default as heatHaze } from "./heatHaze";
export { default as ocean } from "./ocean";
export { default as fire } from "./fire";
export { default as volumetricClouds } from "./volumetricClouds";
export { default as rollingFog } from "./rollingFog";
export { default as thunderstorm } from "./thunderstorm";
export { default as aurora } from "./aurora";
export { default as snowfall } from "./snowfall";
export { default as underwater } from "./underwater";
export { default as printGallery } from "./printGallery";
export { default as pageCurl } from "./pageCurl";
export { default as macroblockSmear } from "./macroblockSmear";
export { default as stencilSpray } from "./stencilSpray";
export { default as ferrofluid } from "./ferrofluid";
export { default as handheldLcd } from "./handheldLcd";
export { default as pinholeCamera } from "./pinholeCamera";
export { default as linocut } from "./linocut";
export { default as foldedPoster } from "./foldedPoster";
export { default as brokenScreen } from "./brokenScreen";
export { default as hologram } from "./hologram";
export { default as circuitBoard } from "./circuitBoard";
export { default as mirrorBall } from "./mirrorBall";
export { default as crayon } from "./crayon";
export { default as fresco } from "./fresco";
export { default as goldLeaf } from "./goldLeaf";
export { default as ukiyoE } from "./ukiyoE";
export { default as cubist } from "./cubist";
export { default as softPastel } from "./softPastel";
export { default as pointillism } from "./pointillism";
export { default as watercolor } from "./watercolor";
export { default as starrySwirls } from "./starrySwirls";
export { default as impasto } from "./impasto";
export { default as brushStrokes } from "./brushStrokes";
export { default as bubbleWrap } from "./bubbleWrap";
export { default as chalkboard } from "./chalkboard";
export { default as temporalPosterHold } from "./temporalPosterHold";
export { default as temporalInkDrying } from "./temporalInkDrying";
export { default as temporalRelief } from "./temporalRelief";
export { default as keyframeSmear } from "./keyframeSmear";
export {
  atkinson,
  burkes,
  floydSteinberg,
  falseFloydSteinberg,
  sierra,
  sierra2,
  sierraLite,
  stucki,
  jarvis,
  horizontalStripe,
  verticalStripe,
} from "./errorDiffusing";

export const filterCategories = [
  "None",
  "Dithering",
  "Color",
  "Stylize",
  "Paint & Drawing",
  "Distort",
  "Glitch",
  "Screens & TV",
  "Cameras & Imaging",
  "Print & Paper",
  "Nature & Materials",
  "Blur & Edges",
  "Motion & Time",
  "3D & Light",
  "Advanced",
];

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? { ...(value as Record<string, unknown>) } : {};

const withPaletteLevels = <T extends FilterDefinition>(
  filter: T,
  levels: number,
  extraOptions: Record<string, unknown> = {},
): T => {
  const options = asObject(filter.options);
  const palette = asObject(options.palette);
  const paletteOptions = asObject(palette.options);
  return {
    ...filter,
    options: {
      ...options,
      ...extraOptions,
      palette: {
        ...palette,
        options: {
          ...paletteOptions,
          levels,
        },
      },
    },
  } as T;
};

// Presets — grouped by category, alphabetized within each
const catalog = [
  // ── None ──
  {
    id: "none",
    displayName: "None",
    filter: noop,
    category: "None",
    description: "Pass-through — leaves the image unchanged. The default chain entry after Clear.",
  },
  // ── Dithering ──
  {
    id: "atkinson",
    displayName: "Atkinson",
    filter: atkinson,
    category: "Dithering",
    description: "Classic Mac dithering with 75% error diffusion for a crisp, high-contrast look",
  },
  {
    id: "binarize",
    displayName: "Binarize",
    filter: binarize,
    category: "Dithering",
    description: "Simple threshold to pure black and white with no error diffusion",
  },
  {
    id: "burkes",
    displayName: "Burkes",
    filter: burkes,
    category: "Dithering",
    description: "Fast two-row error diffusion with smooth gradients",
  },
  {
    id: "dither-gradient",
    displayName: "Dither gradient",
    filter: ditherGradient,
    category: "Dithering",
    description:
      "Generate a smooth gradient and dither it — test pattern or standalone gradient art",
  },
  {
    id: "false-floyd-steinberg",
    displayName: "False Floyd-Steinberg",
    filter: falseFloydSteinberg,
    category: "Dithering",
    description: "Simplified Floyd-Steinberg using only two neighbors for a grainier result",
  },
  {
    id: "floyd-steinberg",
    displayName: "Floyd-Steinberg",
    filter: floydSteinberg,
    category: "Dithering",
    description: "The classic error-diffusion algorithm — balanced quality and speed",
  },
  {
    id: "jarvis",
    displayName: "Jarvis",
    filter: jarvis,
    category: "Dithering",
    description: "Three-row error diffusion for smoother gradients at the cost of speed",
  },
  {
    id: "n-candidate",
    displayName: "N-Candidate",
    filter: nCandidateDither,
    category: "Dithering",
    description:
      "Ordered dithering that picks N weighted palette candidates per pixel — reproduces arbitrary palettes far better than a plain Bayer match",
  },
  {
    id: "ordered",
    displayName: "Ordered",
    filter: ordered,
    category: "Dithering",
    description: "Bayer matrix threshold dithering — fast, tiled, no error diffusion",
  },
  {
    id: "stable-dither",
    displayName: "Stable Dither",
    filter: stableDither,
    category: "Dithering",
    description:
      "Dithering for video: the dots move along with the picture and change only when it does",
  },
  {
    id: "posterize-dither",
    displayName: "Posterize dither",
    filter: posterizeDither,
    category: "Dithering",
    description: "Tone-preserving per-channel Bayer dithering between configurable output levels",
  },
  {
    id: "median-cut",
    displayName: "Median Cut",
    filter: medianCut,
    category: "Dithering",
    description:
      "Build an exact-budget adaptive palette from visible pixels and remap the image to it",
  },
  {
    id: "octree-quantize",
    displayName: "Octree Quantize",
    filter: octreeQuantize,
    category: "Dithering",
    description:
      "Adaptive palette reduction using octree subdivision for a different quantization bias",
  },
  {
    id: "quantize-no-dithering",
    displayName: "Quantize (No dithering)",
    filter: quantize,
    category: "Dithering",
    description: "Reduce colors by snapping each pixel to the nearest palette color",
  },
  {
    id: "random",
    displayName: "Random",
    filter: random,
    category: "Dithering",
    description: "Add random noise before quantizing for a stippled, noisy texture",
  },
  {
    id: "riemersma",
    displayName: "Riemersma",
    filter: riemersma,
    category: "Dithering",
    description: "Hilbert-curve error diffusion with rolling exponential error memory",
  },
  {
    id: "sierra-full",
    displayName: "Sierra (full)",
    filter: sierra,
    category: "Dithering",
    description: "Three-row error diffusion similar to Jarvis but with different weights",
  },
  {
    id: "sierra-lite",
    displayName: "Sierra (lite)",
    filter: sierraLite,
    category: "Dithering",
    description: "Minimal Sierra variant — fast with only two neighbors",
  },
  {
    id: "sierra-two-row",
    displayName: "Sierra (two-row)",
    filter: sierra2,
    category: "Dithering",
    description: "Two-row Sierra for a balance between speed and quality",
  },
  {
    id: "stucki",
    displayName: "Stucki",
    filter: stucki,
    category: "Dithering",
    description: "Three-row error diffusion with sharper results than Jarvis",
  },
  {
    id: "threshold-map",
    displayName: "Threshold map",
    filter: thresholdMap,
    category: "Dithering",
    description:
      "Dither with custom threshold patterns — Bayer, halftone dot, diagonal, cross, diamond",
  },
  {
    id: "triangle-dither",
    displayName: "Triangle dither",
    filter: triangleDither,
    category: "Dithering",
    description: "Triangle-distributed noise dithering for film-like grain",
  },

  // ── Color ──
  {
    id: "blend",
    displayName: "Blend",
    filter: blend,
    category: "Color",
    description: "Blend with a color using standard modes — multiply, screen, overlay, and more",
  },
  {
    id: "brightness-contrast",
    displayName: "Brightness/Contrast",
    filter: brightnessContrast,
    category: "Color",
    description: "Adjust image brightness and contrast levels",
  },
  {
    id: "channel-mixer",
    displayName: "Channel mixer",
    filter: channelMixer,
    category: "Color",
    description: "Arbitrary RGB matrix multiplication — swap, mix, or invert channels",
  },
  {
    id: "chromatic-posterize",
    displayName: "Chromatic posterize",
    filter: chromaticPosterize,
    category: "Color",
    description: "Posterize each RGB channel independently with different level counts",
  },
  {
    id: "clahe",
    displayName: "CLAHE",
    filter: clahe,
    category: "Color",
    description:
      "Alpha-aware contrast-limited adaptive histogram equalization with interpolated local mappings",
  },
  {
    id: "lut",
    displayName: "LUT",
    filter: lut,
    category: "Color",
    description:
      "Iconic colour-grade lookups — ACES, Reinhard, Hable, Teal & Orange, Bleach Bypass, Kodachrome, Technicolor, Cross Process, Matrix, Amber Noir, Faded Film, Cold Winter",
  },
  {
    id: "anime-color-grade",
    displayName: "Anime Color Grade",
    filter: animeColorGrade,
    category: "Color",
    description:
      "Scene-scripted grading with authored value colors, soft highlights, dense chroma, and skin protection",
  },
  {
    id: "anime-ink-lines",
    displayName: "Anime Ink Lines",
    filter: animeInkLines,
    category: "Paint & Drawing",
    description:
      "Noise-resistant XDoG ink extraction with controllable line scale, weight, and compositing",
  },
  {
    id: "anime-sky",
    displayName: "Anime Sky",
    filter: animeSky,
    category: "Color",
    description:
      "Paint likely sky regions with coherent cloud masses, horizon glow, and a controlled color gradient",
  },
  {
    id: "anime-tone-bands",
    displayName: "Anime Tone Bands",
    filter: animeToneBands,
    category: "Color",
    description: "Group smoothed structure into authored shadow, base, and highlight colors",
  },
  {
    id: "atmospheric-haze",
    displayName: "Atmospheric Haze",
    filter: atmosphericHaze,
    category: "Color",
    description: "Painted atmospheric depth haze with horizon lift and sky-tinted bloom",
  },
  {
    id: "color-balance",
    displayName: "Color balance",
    filter: colorBalance,
    category: "Color",
    description: "Shift the balance between complementary color channels",
  },
  {
    id: "color-halftone-rgb",
    displayName: "Color halftone (RGB)",
    filter: colorHalftoneSeparate,
    category: "Print & Paper",
    description: "Area-calibrated additive RGB dot plates with independent registration offsets",
  },
  {
    id: "color-shift",
    displayName: "Color shift",
    filter: colorShift,
    category: "Color",
    description: "Rotate hue and shift saturation/lightness",
  },
  {
    id: "color-threshold",
    displayName: "Color threshold",
    filter: colorThreshold,
    category: "Color",
    description: "Isolate pixels by hue range — keep selected colors, desaturate the rest",
  },
  {
    id: "contour-map",
    displayName: "Contour map",
    filter: contourMap,
    category: "Color",
    description: "Topographic-style elevation bands with distinct colors per luminance level",
  },
  {
    id: "curves",
    displayName: "Curves",
    filter: curves,
    category: "Color",
    description:
      "Remap tonal response with editable control points for RGB or single-channel shaping",
  },
  {
    id: "dodge-burn",
    displayName: "Dodge / Burn",
    filter: dodgeBurn,
    category: "Color",
    description: "Classic darkroom technique — dodge lightens shadows, burn darkens highlights",
  },
  {
    id: "duplex-offset-print",
    displayName: "Duplex / Offset Print",
    filter: duplexPrint,
    category: "Print & Paper",
    description:
      "Sequential accent and dark ink plates clear through continuous tone into visible paper highlights",
  },
  {
    id: "duotone",
    displayName: "Duotone",
    filter: duotone,
    category: "Color",
    description: "Map shadows and highlights to two custom colors",
  },
  {
    id: "echo-combiner",
    displayName: "Echo Combiner",
    filter: echoCombiner,
    category: "Motion & Time",
    description:
      "Amplify movement against the recent average while keeping or removing the static baseline",
  },
  {
    id: "gradient-map",
    displayName: "Gradient map",
    filter: gradientMap,
    category: "Color",
    description: "Map luminance to a three-stop color gradient for creative toning",
  },
  {
    id: "grain-merge",
    displayName: "Grain merge",
    filter: grainMerge,
    category: "Color",
    description: "High-pass texture enhancement — amplifies existing texture without adding noise",
  },
  {
    id: "grayscale",
    displayName: "Grayscale",
    filter: grayscale,
    category: "Color",
    description: "Convert to grayscale using perceptual luminance weights",
  },
  {
    id: "foliage-simplifier",
    displayName: "Foliage Simplifier",
    filter: foliageSimplifier,
    category: "Color",
    description:
      "Collapse leafy or grassy texture into larger painted masses while keeping silhouettes",
  },
  {
    id: "histogram-equalization",
    displayName: "Histogram equalization",
    filter: histogramEqualization,
    category: "Color",
    description: "Redistribute tonal range for better contrast across the image",
  },
  {
    id: "histogram-equalization-per-channel",
    displayName: "Histogram equalization (per-channel)",
    category: "Color",
    description: "Equalize each RGB channel independently — can introduce color shifts",
    filter: {
      ...histogramEqualization,
      options: { ...histogramEqualization.options, perChannel: true },
    },
  },
  {
    id: "invert",
    displayName: "Invert",
    filter: invert,
    category: "Color",
    description: "Flip all colors to their complement (negative)",
  },
  {
    id: "levels",
    displayName: "Levels",
    filter: levels,
    category: "Color",
    description: "Adjust black point, white point, and gamma for precise tonal control",
  },
  {
    id: "chroma-key",
    displayName: "Chroma key",
    filter: chromaKey,
    category: "Color",
    description: chromaKey.description,
  },
  {
    id: "luma-matte",
    displayName: "Luma Matte",
    filter: lumaMatte,
    category: "Color",
    description: "Luma key with adjustable threshold, feather and transparent background",
  },
  {
    id: "palette-mapper-by-hue-bands",
    displayName: "Palette Mapper by Hue Bands",
    filter: paletteMapper,
    category: "Color",
    description: "Map hue families into fixed palette slots while preserving tonal structure",
  },
  {
    id: "posterize",
    displayName: "Posterize",
    filter: posterize,
    category: "Color",
    description: "Reduce color levels per channel for a flat, poster-like look",
  },
  {
    id: "sepia",
    displayName: "Sepia",
    filter: sepia,
    category: "Color",
    description: "Warm monochrome toning with adjustable intensity",
  },
  {
    id: "solarize",
    displayName: "Solarize",
    filter: solarize,
    category: "Color",
    description: "Partially invert tones above a threshold for a surreal darkroom effect",
  },
  {
    id: "vignette",
    displayName: "Vignette",
    filter: vignette,
    category: "Color",
    description: "Darken image edges with adjustable radius, softness, and shape",
  },

  // ── Stylize ──
  {
    id: "anime-rim-light",
    displayName: "Anime Rim Light",
    filter: animeRimLight,
    category: "Stylize",
    description:
      "Directional colored contour light for anime-style compositing and dramatic scene accents",
  },
  {
    id: "ascii",
    displayName: "ASCII",
    filter: ascii,
    category: "Stylize",
    description: "Render the image as ASCII characters based on brightness",
  },
  {
    id: "cmyk-halftone",
    displayName: "CMYK halftone",
    filter: cmykHalftone,
    category: "Print & Paper",
    description: "Idealized unprofiled CMYK AM screens with independent plate angles",
  },
  {
    id: "contour-lines",
    displayName: "Contour lines",
    filter: contourLines,
    category: "Paint & Drawing",
    description: "Antialiased topographic isolines and flat endpoint-preserving luminance bands",
  },
  {
    id: "cross-stitch",
    displayName: "Cross-stitch",
    filter: crossStitch,
    category: "Nature & Materials",
    description: "Render the image as stitched X patterns on fabric for an embroidery look",
  },
  {
    id: "crosshatch",
    displayName: "Crosshatch",
    filter: crosshatch,
    category: "Paint & Drawing",
    description: "Simulate pen-and-ink crosshatching with luminance-driven line density",
  },
  {
    id: "delaunay-triangulation",
    displayName: "Delaunay triangulation",
    filter: delaunay,
    category: "Stylize",
    description:
      "Full-frame low-poly triangle mesh with deterministic edge-weighted point placement",
  },
  {
    id: "dot-matrix",
    displayName: "Dot matrix",
    filter: dotMatrix,
    category: "Print & Paper",
    description:
      "Fixed circular printer-pin strikes with ordered tone density and ink/paper colors",
  },
  {
    id: "edge-trace",
    displayName: "Edge trace",
    filter: edgeTrace,
    category: "Paint & Drawing",
    description:
      "Canny-like localized edge tracing with continuous line width and configurable color",
  },
  {
    id: "engraving",
    displayName: "Engraving",
    filter: engraving,
    category: "Print & Paper",
    description:
      "Parallel lines whose thickness varies with luminance — currency/illustration style",
  },
  {
    id: "flip-dot-display",
    displayName: "Flip-Dot Display",
    filter: flipDotDisplay,
    category: "Screens & TV",
    description: "A bus sign of dots that flip over to their bright side, only so many at a time",
  },
  {
    id: "engraving-blueprint",
    displayName: "Engraving (Blueprint)",
    category: "Print & Paper",
    description: "Engraving lines rendered in blueprint Prussian blue on white",
    filter: {
      ...engraving,
      options: {
        ...engraving.options,
        inkColor: THEMES.BLUEPRINT[0].slice(0, 3),
        paperColor: THEMES.BLUEPRINT[3].slice(0, 3),
      },
    },
  },
  {
    id: "halftone",
    displayName: "Halftone",
    filter: halftone,
    category: "Print & Paper",
    description: "Simulate print halftone with variable-size dots",
  },
  {
    id: "k-means",
    displayName: "K-means",
    filter: kmeans,
    category: "Stylize",
    description: "Seeded alpha-aware color clustering with perceptual Lab or legacy RGB distance",
  },
  {
    id: "kuwahara",
    displayName: "Kuwahara",
    filter: kuwahara,
    category: "Blur & Edges",
    description: "Edge-preserving smoothing for a painterly, watercolor-like look",
  },
  {
    id: "line-art",
    displayName: "Line art",
    filter: lineArt,
    category: "Paint & Drawing",
    description: "Extract clean black lines from edges, removing all shading",
  },
  {
    id: "matrix-rain",
    displayName: "Matrix rain",
    filter: matrixRain,
    category: "Stylize",
    description: "Matrix-style falling character rain using input image luminance",
  },
  {
    id: "mezzotint",
    displayName: "Mezzotint",
    filter: mezzotint,
    category: "Print & Paper",
    description:
      "Dark-ground tonal intaglio with crossed rocker burr, scraped light, ink, paper, and plate wear",
  },
  {
    id: "mosaic-tile",
    displayName: "Mosaic tile",
    filter: mosaicTile,
    category: "Nature & Materials",
    description:
      "Alpha-aware sampled tile colors with grout lines and per-tile brightness variation",
  },
  {
    id: "oil-painting",
    displayName: "Oil painting",
    filter: oilPainting,
    category: "Paint & Drawing",
    description: "Choose modal local paint colors from circular luminance neighborhoods",
  },
  {
    id: "pencil-sketch",
    displayName: "Pencil sketch",
    filter: pencilSketch,
    category: "Paint & Drawing",
    description: "Directional graphite hatching that follows image tone and edge flow",
  },
  {
    id: "pixel-art-upscale",
    displayName: "Pixel art upscale",
    filter: scale2x,
    category: "Stylize",
    description: "Make big pixels and round their corners with Scale2x or Eagle, as emulators do",
  },
  {
    id: "pixel-outline",
    displayName: "Pixel outline",
    filter: pixelOutline,
    category: "Stylize",
    description: "Alpha-aware sprite borders around sharp color and silhouette changes",
  },
  {
    id: "pixelate",
    displayName: "Pixelate",
    filter: pixelate,
    category: "Stylize",
    description: "Downscale into chunky pixel blocks",
  },
  {
    id: "hex-pixelate",
    displayName: "Hex pixelate",
    filter: hexPixelate,
    category: "Stylize",
    description: "Pixelate into staggered hex cells instead of square blocks",
  },
  {
    id: "facet-crystalize-grid",
    displayName: "Facet / Crystalize Grid",
    filter: facet,
    category: "Stylize",
    description: "Seeded faceted planes with antialiased seams and center or local-mean color",
  },
  {
    id: "halftone-line",
    displayName: "Halftone Line",
    filter: halftoneLine,
    category: "Print & Paper",
    description:
      "Render tone-calibrated periodic line screens with constant, luminance, or edge-following angles",
  },
  {
    id: "pop-art",
    displayName: "Pop art",
    filter: popArt,
    category: "Print & Paper",
    description: "Area-correct rotatable Ben-Day dots with posterized color and configurable paper",
  },
  {
    id: "posterize-edges",
    displayName: "Posterize edges",
    filter: posterizeEdges,
    category: "Stylize",
    description: "Comic book / cel-shaded look — posterized colors with dark edge outlines",
  },
  {
    id: "smooth-posterize",
    displayName: "Smooth posterize",
    filter: smoothPosterize,
    category: "Stylize",
    description: "Posterize with smooth gradient transitions between bands — painted look",
  },
  {
    id: "stained-glass",
    displayName: "Stained glass",
    filter: stainedGlass,
    category: "Nature & Materials",
    description:
      "Voronoi panes with average, median, or dominant visible color and anti-aliased lead came",
  },
  {
    id: "stamp",
    displayName: "Stamp",
    filter: stamp,
    category: "Print & Paper",
    description: "Bold rubber-stamp print with rough edges and uneven ink coverage",
  },
  {
    id: "stipple",
    displayName: "Stipple",
    filter: stipple,
    category: "Paint & Drawing",
    description: "Pointillist dot placement sized by luminance — no grid",
  },
  {
    id: "stripe-horizontal",
    displayName: "Stripe (horizontal)",
    filter: horizontalStripe,
    category: "Stylize",
    description: "Overlay horizontal stripe pattern over the image",
  },
  {
    id: "stripe-vertical",
    displayName: "Stripe (vertical)",
    filter: verticalStripe,
    category: "Stylize",
    description: "Overlay vertical stripe pattern over the image",
  },
  {
    id: "toon-cel-shade",
    displayName: "Toon / Cel Shade",
    filter: toon,
    category: "Paint & Drawing",
    description: "Flat cartoon color bands with inked outlines for a cleaner cel-shaded look",
  },
  {
    id: "triangle-pixelate",
    displayName: "Triangle pixelate",
    filter: trianglePixelate,
    category: "Stylize",
    description: "Pixelate into alternating triangle cells for a faceted low-poly mosaic look",
  },
  {
    id: "voronoi",
    displayName: "Voronoi",
    filter: voronoi,
    category: "Stylize",
    description: "Seeded exact Voronoi regions filled with alpha-aware average source colors",
  },
  {
    id: "woodcut",
    displayName: "Woodcut",
    filter: woodcut,
    category: "Print & Paper",
    description: "High-contrast relief with carved line texture following edge contours",
  },
  {
    id: "zigzag",
    displayName: "Zigzag",
    filter: zigzag,
    category: "Stylize",
    description: "Zigzag herringbone pattern where line thickness encodes luminance",
  },
  {
    id: "cyanotype",
    displayName: "Cyanotype",
    filter: cyanotype,
    category: "Print & Paper",
    description:
      "Washed cyanotype paper with bounded Prussian-blue image density, granulation, and directional fibers",
  },
  {
    id: "sdf-stylize",
    displayName: "SDF Stylize",
    filter: sdfStylize,
    category: "Stylize",
    description:
      "True signed-distance styling via boundary jump-flood: isolines, offset bands, or bevelled fills",
  },
  {
    id: "sdf-medial-axis",
    displayName: "SDF Medial Axis",
    filter: sdfMedialAxis,
    category: "Stylize",
    description: "Reveal a silhouette's topological skeleton where nearest-boundary regions meet",
  },
  {
    id: "flow-crosshatch",
    displayName: "Flow Crosshatch",
    filter: flowCrosshatch,
    category: "Paint & Drawing",
    description: "Ink hatching whose strokes follow the shapes in the picture, not a fixed angle",
  },
  {
    id: "line-integral-convolution",
    displayName: "Line Integral Convolution",
    filter: lic,
    category: "Stylize",
    description: "Convolve noise along the gradient-tangent flow field — silky directional streaks",
  },
  {
    id: "quasicrystal-mosaic",
    displayName: "Quasicrystal Mosaic",
    filter: quasicrystalMosaic,
    category: "Stylize",
    description:
      "Aperiodic interference facets with forbidden rotational symmetry, source-modulated phase, and relief shading",
  },
  {
    id: "suminagashi-marbling",
    displayName: "Suminagashi Marbling",
    filter: suminagashiMarbling,
    category: "Paint & Drawing",
    description:
      "Floating ink rings combed through a source-derived contour flow and transferred onto fibrous paper",
  },
  {
    id: "wallpaper-tiling",
    displayName: "Wallpaper Tiling",
    filter: wallpaperTiling,
    category: "Stylize",
    description:
      "Crystallographic symmetry groups (P1, P2, PMM, P4M, P6M) fold the image into repeated tiles",
  },

  // ── Distort ──
  {
    id: "chromatic-aberration",
    displayName: "Chromatic aberration",
    filter: chromaticAberration,
    category: "Distort",
    description: "Offset color channels to simulate lens fringing",
  },
  {
    id: "chromatic-aberration-per-channel",
    displayName: "Chromatic aberration (per-channel)",
    category: "Distort",
    description: "Move each RGB channel independently for extreme color splitting",
    filter: {
      ...chromaticAberration,
      options: { ...chromaticAberration.options, mode: "INDEPENDENT" },
    },
  },
  {
    id: "displace",
    displayName: "Displace",
    filter: displace,
    category: "Distort",
    description: "Warp pixels using the image's own luminance as a displacement map",
  },
  {
    id: "displace-smooth",
    displayName: "Displace (smooth)",
    category: "Distort",
    description: "Displacement mapping with a blurred source for gentler warping",
    filter: { ...displace, options: { ...displace.options, warpSource: "BLURRED" } },
  },
  {
    id: "flip",
    displayName: "Flip",
    filter: flip,
    category: "Distort",
    description: "Flip the image horizontally, vertically, or both",
  },
  {
    id: "camera-shake",
    displayName: "Camera Shake",
    filter: cameraShake,
    category: "Distort",
    description:
      "Handheld whole-frame wobble — translation, rotation, and slight zoom breathing over time",
  },
  {
    id: "rhythmic-wobble",
    displayName: "Rhythmic Wobble",
    filter: rhythmicWobble,
    category: "Distort",
    description: "Periodic whole-frame wobble with smooth sinusoidal drift and zoom breathing",
  },
  {
    id: "lens-distortion",
    displayName: "Lens distortion",
    filter: lensDistortion,
    category: "Distort",
    description:
      "Bend the picture like a lens: the edges stretch outwards, or bulge as a barrel below zero",
  },
  {
    id: "lens-distortion-pincushion",
    displayName: "Lens distortion (pincushion)",
    category: "Distort",
    description: "Bulge the picture like the barrel of a wide-angle lens",
    filter: { ...lensDistortion, options: { ...lensDistortion.options, k1: -0.3 } },
  },
  {
    id: "lens-flare",
    displayName: "Lens flare",
    filter: lensFlare,
    category: "3D & Light",
    description: "Linear-light bloom, anamorphic streaking, and chromatic optical-axis ghosts",
  },
  {
    id: "liquify",
    displayName: "Liquify",
    filter: liquify,
    category: "Distort",
    description: "Organic pixel warping driven by luminance gradients",
  },
  {
    id: "isometric-extrude",
    displayName: "Isometric Extrude",
    filter: isometricExtrude,
    category: "Distort",
    description: "Turn the image into stacked isometric slabs with a directional extrusion shadow",
  },
  {
    id: "mirror-kaleidoscope",
    displayName: "Mirror / Kaleidoscope",
    filter: mirror,
    category: "Distort",
    description: "Reflect the image along axes or create radial kaleidoscope patterns",
  },
  {
    id: "mode-7",
    displayName: "Mode 7",
    filter: mode7,
    category: "Distort",
    description: "Project the image onto a receding floor plane like a classic console racer",
  },
  {
    id: "polar-transform",
    displayName: "Polar transform",
    filter: polarTransform,
    category: "Distort",
    description: "Wrap a rectangle into a circle or unwrap a circular image into a strip",
  },
  {
    id: "pinch",
    displayName: "Pinch",
    filter: pinch,
    category: "Distort",
    description: "Squeeze pixels toward or away from center — radial scale distortion",
  },
  {
    id: "ripple",
    displayName: "Ripple",
    filter: ripple,
    category: "Distort",
    description: "Concentric circular waves radiating from center",
  },
  {
    id: "sdf-flow-warp",
    displayName: "SDF Flow Warp",
    filter: sdfFlowWarp,
    category: "Distort",
    description: "Warp the source along normals and tangents of its signed-distance silhouette",
  },
  {
    id: "refractive-glass",
    displayName: "Refractive Glass",
    filter: refractiveGlass,
    category: "Distort",
    description:
      "Refract the image through luminance relief, cut edges, or frosted procedural glass",
  },
  {
    id: "picture-in-picture",
    displayName: "Picture in Picture",
    filter: pictureInPicture,
    category: "Distort",
    description:
      "Lays a small copy over the picture. On a branch it is a window onto other filters",
  },
  {
    id: "transform",
    displayName: "Transform",
    filter: transform,
    category: "Distort",
    description: transform.description,
  },
  {
    id: "rotate",
    displayName: "Rotate",
    filter: rotate,
    category: "Distort",
    description: "Arbitrary angle rotation with bilinear sampling",
  },
  {
    id: "smudge",
    displayName: "Smudge",
    filter: smudge,
    category: "Distort",
    description: "Paint-like smudging — drags color along a direction",
  },
  {
    id: "spherize",
    displayName: "Spherize",
    filter: spherize,
    category: "Distort",
    description: "Wrap image onto a sphere surface with adjustable strength",
  },
  {
    id: "stretch",
    displayName: "Stretch",
    filter: stretch,
    category: "Distort",
    description: "Non-uniform X/Y scaling from center",
  },
  {
    id: "swirl",
    displayName: "Swirl",
    filter: swirl,
    category: "Distort",
    description: "Twist the image with rotation that increases toward the center",
  },
  {
    id: "time-warp-displacement",
    displayName: "Time-warp Displacement",
    filter: timeWarpDisplacement,
    category: "Motion & Time",
    description: "Use luminance or position to sample different recent moments per pixel",
  },
  {
    id: "turbulence",
    displayName: "Turbulence",
    filter: turbulence,
    category: "Distort",
    description: "Smooth noise-driven displacement for organic warping",
  },
  {
    id: "wave",
    displayName: "Wave",
    filter: wave,
    category: "Distort",
    description: "Displace pixels along sine waves for a ripple effect",
  },
  {
    id: "mobius-transform",
    displayName: "Möbius transform",
    filter: mobius,
    category: "Distort",
    description:
      "Complex-plane Möbius transformation z → (az+b)/(cz+d) — conformal warp with spiralling fixed-point structure",
  },
  {
    id: "droste-spiral",
    displayName: "Droste spiral",
    filter: droste,
    category: "Distort",
    description:
      "Log-polar spiral recursion à la Escher's Prentententoonstelling — the image wraps into itself with an adjustable twist",
  },
  {
    id: "anamorphic-cylinder",
    displayName: "Anamorphic Cylinder",
    filter: anamorphicCylinder,
    category: "Distort",
    description:
      "Cylindrical anamorphosis — image stays normal inside a mirror radius and stretches logarithmically outside it",
  },
  {
    id: "fractal-flame",
    displayName: "Fractal Flame",
    filter: fractalFlame,
    category: "Advanced",
    description:
      "Per-pixel fractal-flame-style IFS variations: swirl, spherical, horseshoe, heart, and more with layered multi-tap accumulation",
  },

  // ── Glitch ──
  {
    id: "analog-static",
    displayName: "Analog static",
    filter: analogStatic,
    category: "Glitch",
    description: "Snow of a weak TV signal, with noise bands, ghosts and a rolling picture",
  },
  {
    id: "bit-crush",
    displayName: "Bit crush",
    filter: bitCrush,
    category: "Glitch",
    description: "Reduce bit depth per channel for harsh color banding",
  },
  {
    id: "bitplane-dropout",
    displayName: "Bitplane Dropout",
    filter: bitplaneDropout,
    category: "Glitch",
    description:
      "Corrupt specific RGB bitplanes in bursts so significance levels drop, freeze, or flip like real digital faults",
  },
  {
    id: "crc-stripe-reject",
    displayName: "CRC Stripe Reject",
    filter: crcStripeReject,
    category: "Glitch",
    description:
      "Reject stripes or tiles like failed CRC packets, then conceal with hold, row-copy, or nearest-valid fill",
  },
  {
    id: "channel-separation",
    displayName: "Channel separation",
    filter: channelSeparation,
    category: "Glitch",
    description: "Split and offset RGB channels for a glitchy color-fringe look",
  },
  {
    id: "data-bend",
    displayName: "Data bend",
    filter: dataBend,
    category: "Glitch",
    description: "Treat pixel data as audio — apply echo, reverb, bitcrush, or reverse",
  },
  {
    id: "datamosh",
    displayName: "Datamosh",
    filter: datamosh,
    category: "Glitch",
    description:
      "Simulate I-frame removal — blocks persist, smear, and corrupt like broken video compression",
  },
  {
    id: "glitch",
    displayName: "Glitch",
    filter: glitchblob,
    category: "Glitch",
    description:
      "Corrupt image data for digital artifacts, from shifting slices to cumulative glitch patterns",
  },
  {
    id: "glitch-blocks",
    displayName: "Glitch blocks",
    filter: glitchBlocks,
    category: "Glitch",
    description: "Rectangular block displacement — simulates GPU memory corruption",
  },
  {
    id: "interlace-tear",
    displayName: "Interlace tear",
    filter: interlaceTear,
    category: "Glitch",
    description: "Even/odd row offset simulating torn interlaced video",
  },
  {
    id: "jitter",
    displayName: "Jitter",
    filter: jitter,
    category: "Glitch",
    description: "Randomly shift pixel rows for a shaky, unstable signal look",
  },
  {
    id: "jpeg-artifact",
    displayName: "JPEG artifact",
    filter: jpegArtifact,
    category: "Glitch",
    description:
      "Apply padded 8×8 DCT compression with separate luma/chroma quality and real 4:4:4, 4:2:2, or 4:2:0 sampling",
  },
  {
    id: "palette-index-drift",
    displayName: "Palette Index Drift",
    filter: paletteIndexDrift,
    category: "Glitch",
    description:
      "Map into an indexed palette, then drift the lookup table over time so colors break while geometry stays stable",
  },
  {
    id: "pixel-drift",
    displayName: "Pixel drift",
    filter: pixelDrift,
    category: "Glitch",
    description: "Pixels fall or rise based on luminance — melting/gravity effect",
  },
  {
    id: "pixel-scatter",
    displayName: "Pixel scatter",
    filter: pixelScatter,
    category: "Glitch",
    description: "Explode pixels outward from edges — disintegration effect",
  },
  {
    id: "pixelsort",
    displayName: "Pixelsort",
    category: "Glitch",
    description:
      "Deterministically sort seeded pixel spans by brightness or color-space channel order",
    filter: withPaletteLevels(pixelsort, 256),
  },
  {
    id: "scan-line-shift",
    displayName: "Scan line shift",
    filter: scanLineShift,
    category: "Glitch",
    description: "Offset horizontal scan line blocks for a broken display glitch effect",
  },
  {
    id: "scanline-warp",
    displayName: "Scanline Warp",
    filter: scanlineWarp,
    category: "Glitch",
    description: "Sinusoidal horizontal displacement with animatable phase — wavy CRT glitch",
  },

  {
    id: "anisotropic-diffusion",
    displayName: "Anisotropic diffusion",
    filter: anisotropicDiffusion,
    category: "Blur & Edges",
    description: "Half-float Perona–Malik smoothing with shared color-edge guidance",
  },
  {
    id: "anaglyph-3d",
    displayName: "Anaglyph 3D",
    filter: anaglyph,
    category: "Print & Paper",
    description:
      "Single-image synthetic stereo anaglyph with convergence-centered disparity and a linear-light Dubois red/cyan projection",
  },
  {
    id: "apollo-slow-scan-tv",
    displayName: "Apollo Slow-Scan TV",
    filter: apolloSstv,
    category: "Screens & TV",
    description:
      "Apollo 320/10 or 1280/0.625 slow-scan camera through the RCA kinescope, vidicon, and magnetic-disc converter",
  },
  {
    id: "apple-ii-hgr",
    displayName: "Apple II HGR",
    filter: appleIihgr,
    category: "Screens & TV",
    description:
      "Apple II high-resolution graphics: 280×192 dots that a color set shows as six colors",
  },
  {
    id: "amiga-ham6",
    displayName: "Amiga HAM6",
    filter: amigaHam6,
    category: "Screens & TV",
    description: "Amiga OCS six-plane hold-and-modify encoding with a legal stateful opcode stream",
  },
  {
    id: "bayer-sensor",
    displayName: "Bayer Sensor",
    filter: bayerSensor,
    category: "Cameras & Imaging",
    description:
      "Bayer CFA capture with true nearest/bilinear or 5×5 gradient-corrected demosaicing, shot/read noise, crosstalk, optical low-pass filtering, and stable defects",
  },
  {
    id: "baird-televisor",
    displayName: "Baird Televisor",
    filter: bairdTelevisor,
    category: "Screens & TV",
    description:
      "Baird/BBC 30-line vertical mechanical television with a Nipkow-disc raster and modulated neon lamp",
  },
  {
    id: "camera-monitor",
    displayName: "Camera Monitor",
    filter: cameraMonitor,
    category: "Cameras & Imaging",
    description:
      "Camera monitor aids: focus peaking, exposure zebras, false color zones on gray, and clipping warnings",
  },
  {
    id: "ccd-charge-smear",
    displayName: "CCD Charge Smear",
    filter: ccdChargeSmear,
    category: "Cameras & Imaging",
    description:
      "Bright lights draw a streak from top to bottom of the picture, or spill along their column, as on a CCD",
  },
  {
    id: "cga-composite",
    displayName: "CGA Composite",
    filter: cgaComposite,
    category: "Screens & TV",
    description:
      "IBM CGA through legal RGBI palettes or phase-sensitive NTSC composite artifact-color decoding",
  },
  {
    id: "crt-emulation",
    displayName: "CRT emulation",
    category: "Screens & TV",
    description:
      "Profiled CRT display model with voltage-to-light transfer, beam-current raster, phosphor masks, overscan, convergence, and faceplate bloom",
    filter: withPaletteLevels(rgbStripe, 256),
  },
  {
    id: "crt-degauss",
    displayName: "CRT Degauss",
    filter: crtDegauss,
    category: "Screens & TV",
    description:
      "Fire a decaying degauss pulse with raster wobble, phosphor mislanding, and a bright magnetic flash",
  },
  {
    id: "daguerreotype",
    displayName: "Daguerreotype",
    filter: daguerreotype,
    category: "Cameras & Imaging",
    description:
      "A silver plate that sees blue but hardly red, and shines or darkens with the angle of view",
  },
  {
    id: "digicam-flash",
    displayName: "Digicam Flash",
    filter: digicamFlash,
    category: "Cameras & Imaging",
    description:
      "Flat-scene point-and-shoot flash proxy with linear-light ambient/flash exposure, an off-axis beam, flash-only white balance, lens falloff, and sensor saturation",
  },
  {
    id: "dlp-color-wheel",
    displayName: "DLP Color Wheel",
    filter: dlpColorWheel,
    category: "Screens & TV",
    description:
      "Single-chip DLP sequential illumination with motion color breakup, micromirror bit planes, and projection softness",
  },
  {
    id: "deep-fry",
    displayName: "Deep fry",
    filter: deepFry,
    category: "Stylize",
    description:
      "Extreme contrast, oversaturation, and JPEG artifacts — the deep-fried meme aesthetic",
  },
  {
    id: "e-ink-color",
    displayName: "E-ink (color)",
    category: "Screens & TV",
    description:
      "An e-reader with a printed color filter, as seen at reading distance: dark, pale colors over 16 grays of ink",
    filter: withPaletteLevels(eink, 256, { mode: "COLOR" }),
  },
  {
    id: "e-ink-grayscale",
    displayName: "E-ink (grayscale)",
    filter: eink,
    category: "Screens & TV",
    description:
      "An e-reader with 16 grays of ink, paper grain, page flashes and traces of the last page",
  },
  {
    id: "edge-glow",
    displayName: "Edge glow",
    filter: edgeGlow,
    category: "Stylize",
    description: "Neon-colored edge outlines on a dark background — cyberpunk/Tron aesthetic",
  },
  {
    id: "fax-machine",
    displayName: "Fax machine",
    filter: faxMachine,
    category: "Print & Paper",
    description:
      "ITU-T T.4 Group 3 / T.6 Group 4 scan-line coding, channel errors, dependent-line damage, and E.453 concealment",
  },
  {
    id: "film-burn",
    displayName: "Film burn",
    filter: filmBurn,
    category: "Cameras & Imaging",
    description:
      "Projection-gate heat damage with warped dyes, blistered crust, cracked emulsion, and exposed-lamp cores",
  },
  {
    id: "film-grain",
    displayName: "Film grain",
    filter: filmGrain,
    category: "Cameras & Imaging",
    description:
      "Density-aware film granularity with smooth clusters, correlated color layers, and optional frame motion",
  },
  {
    id: "ink-bleed",
    displayName: "Ink Bleed",
    filter: inkBleed,
    category: "Print & Paper",
    description:
      "Dark ink wicks through an anisotropic paper-fiber field with heterogeneous capillary edges",
  },
  {
    id: "paper-texture",
    displayName: "Paper Texture",
    filter: paperTexture,
    category: "Print & Paper",
    description:
      "Antialiased paper fibres, alternating canvas and linen weave, kraft liner, or parchment formation over the image",
  },
  {
    id: "sumi-e",
    displayName: "Sumi-e",
    filter: sumiE,
    category: "Paint & Drawing",
    description:
      "Stylized Japanese ink wash with softened tonal bands, contour ink, and directionally fibrous washi formation",
  },
  {
    id: "gameboy-camera",
    displayName: "Gameboy Camera",
    filter: gameboyCamera,
    category: "Cameras & Imaging",
    description:
      "Mitsubishi M64282FP exposure, gain, bias, inversion and edge registers with cartridge four-tone dithering",
  },
  {
    id: "infrared-photography",
    displayName: "Infrared photography",
    filter: infrared,
    category: "Cameras & Imaging",
    description:
      "Estimated visible-RGB infrared film response with Wood-effect monochrome and Aerochrome-style channel mapping",
  },
  {
    id: "lcd-display",
    displayName: "LCD display",
    filter: lcdDisplay,
    category: "Screens & TV",
    description:
      "A panel seen from close by: red, green and blue in stripes, PenTile or diamonds, where white stays white",
  },
  {
    id: "lenticular",
    displayName: "Lenticular",
    filter: lenticular,
    category: "Print & Paper",
    description:
      "A lenticular print: each lens shows one column of one of several views, made from a single picture",
  },
  {
    id: "laser-speckle-projector",
    displayName: "Laser Speckle Projector",
    filter: laserSpeckleProjector,
    category: "Screens & TV",
    description:
      "Linear-light laser-projector irradiance with coherent speckle, independent-pattern diversity, scan structure, and optical bloom",
  },
  {
    id: "light-leak",
    displayName: "Light leak",
    filter: lightLeak,
    category: "Cameras & Imaging",
    description: "Light that got into the camera at an edge and fogged the film, added as light",
  },
  {
    id: "mavica-fd7",
    displayName: "Mavica FD7",
    filter: mavicaFd7,
    category: "Cameras & Imaging",
    description:
      "Sony MVC-FD7 still-camera proxy with VGA CCD sampling, interlaced field capture, period JPEG budgets, scene modes, and optional flash artifacts",
  },
  {
    id: "metadata-mismatch-decode",
    displayName: "Metadata Mismatch Decode",
    filter: metadataMismatchDecode,
    category: "Screens & TV",
    description:
      "Apply wrong gamma, matrix, range, and chroma assumptions to mimic authentic decode metadata failures",
  },
  {
    id: "moire-aliasing",
    displayName: "Moiré / Aliasing",
    filter: moireAliasing,
    category: "Screens & TV",
    description:
      "Lattice-derived capture aliasing from rotated scene sampling, RGB display emitters, or conventional CMYK print screens",
  },
  {
    id: "newspaper",
    displayName: "Newspaper",
    filter: newspaper,
    category: "Print & Paper",
    description:
      "Black halftone dots on newsprint, with the dot gain and pale black of a coldset press, folds and yellowed paper",
  },
  {
    id: "night-vision",
    displayName: "Night vision",
    filter: nightVision,
    category: "Cameras & Imaging",
    description:
      "Visible-luminance image-intensifier proxy with MCP-like gain, signal-dependent noise, green phosphor bloom, and tube vignette",
  },
  {
    id: "nokia-lcd",
    displayName: "Nokia LCD",
    filter: nokiaLcd,
    category: "Screens & TV",
    description:
      "PCD8544-style 84×48 two-state LCD with display-grid ordered dithering and preserved green optical states",
  },
  {
    id: "vector-display",
    displayName: "Vector Display",
    filter: vectorDisplay,
    category: "Screens & TV",
    description: "Redraws the image with glowing beam strokes, like a Vectrex or Asteroids screen",
  },
  {
    id: "vectorscope",
    displayName: "Vectorscope",
    filter: vectorscope,
    category: "Cameras & Imaging",
    description: "Plots the image's hues and color strength on a broadcast vectorscope",
  },
  {
    id: "vectorscope-black-glass",
    displayName: "Vectorscope (Black Glass)",
    filter: blackGlassVectorscope,
    category: "Cameras & Imaging",
    description: "Plots the image's colors on a black-glass cockpit display with live readouts",
  },
  {
    id: "oscilloscope",
    displayName: "Oscilloscope",
    filter: oscilloscope,
    category: "Cameras & Imaging",
    description:
      "Image-derived luma waveform, column trace, or RGB parade rendered as a persistent phosphor instrument display",
  },
  {
    id: "plato-plasma",
    displayName: "PLATO Plasma",
    filter: platoPlasma,
    category: "Screens & TV",
    description:
      "Control Data's square 512×512 bistable orange-neon plasma panel with optional microfiche underlay",
  },
  {
    id: "pal-secam",
    displayName: "PAL / SECAM",
    filter: palSecam,
    category: "Screens & TV",
    description:
      "BT.1700 PAL/SECAM composite signal with delay-line decoding, bandwidth, phase, tuning and crosstalk faults",
  },
  {
    id: "photocopier",
    displayName: "Photocopier",
    filter: photocopier,
    category: "Print & Paper",
    description:
      "Copy with hard contrast, dark edges around paler solid areas, stray toner and small voids",
  },
  {
    id: "polaroid",
    displayName: "Polaroid",
    filter: polaroid,
    category: "Cameras & Imaging",
    description:
      "Developed instant-film grade with warm dye balance, lifted blacks, fixed grain, and optical vignetting",
  },
  {
    id: "projection-film",
    displayName: "Projection film",
    filter: projectionFilm,
    category: "Cameras & Imaging",
    description:
      "Mechanical 16/35 mm projection with weave, density grain, dark gate debris, scratches, flicker, and bloom",
  },
  {
    id: "pxl-2000",
    displayName: "PXL-2000",
    filter: pxl2000,
    category: "Cameras & Imaging",
    description:
      "Fisher-Price 120×90 monochrome CCD, 15 Hz ping-pong capture, 90 kHz luma, and FM cassette recording",
  },
  {
    id: "risograph",
    displayName: "Risograph",
    filter: risographMulti,
    category: "Print & Paper",
    description:
      "Two to four transparent spot inks through grainy stencils, laid over each other a little out of place",
  },
  {
    id: "rolling-shutter",
    displayName: "Rolling Shutter",
    filter: rollingShutter,
    category: "Cameras & Imaging",
    description:
      "Each line of the sensor is read a little later, which slants and bends what moves",
  },
  {
    id: "schlieren-optics",
    displayName: "Schlieren Optics",
    filter: schlierenOptics,
    category: "Cameras & Imaging",
    description:
      "Directional knife-edge and color schlieren views of source-derived refractive gradients",
  },
  {
    id: "x-ray",
    displayName: "X-Ray",
    filter: xray,
    category: "Cameras & Imaging",
    description:
      "Beer–Lambert radiograph proxy: image luminance stands in for path-integrated density, with Compton-scatter veiling glare and dose-dependent quantum mottle",
  },
  {
    id: "scanning-electron-micrograph",
    displayName: "Scanning Electron Micrograph",
    filter: scanningElectronMicrograph,
    category: "Cameras & Imaging",
    description:
      "Read luminance as invented topography, then light it by secant-law secondary-electron yield — bright rims, off-axis detector shading, scan noise",
  },
  {
    id: "radar-ppi",
    displayName: "Radar PPI",
    filter: radarPpi,
    category: "Cameras & Imaging",
    description:
      "Rotating plan-position-indicator scope — 1/r⁴ radar-equation falloff with STC, exponential phosphor persistence behind the sweep, short-range sea and rain clutter, range rings and bearing graticule. There is no radar data: image luminance stands in for target reflectivity, spread into arcs by the antenna's beam",
  },
  {
    id: "screen-print-misregistration",
    displayName: "Screen Print / Misregistration",
    filter: screenPrint,
    category: "Print & Paper",
    description:
      "Flat transparent inks through halftone screens at the usual angles, with dot gain and plates that slipped",
  },
  {
    id: "scanline",
    displayName: "Scanline",
    category: "Screens & TV",
    description:
      "Resolution-independent CRT raster lines with a luminance-dependent Gaussian beam profile and legacy row modes",
    filter: withPaletteLevels(scanline, 256, { mode: "BEAM_PROFILE" }),
  },
  {
    id: "spectrogram",
    displayName: "Spectrogram",
    filter: spectrogram,
    category: "Cameras & Imaging",
    description:
      "Spatial-frequency spectrogram treating each image column as a Hann-windowed signal with fixed-reference dB magnitude and linear or log frequency spacing",
  },
  {
    id: "teletext",
    displayName: "Teletext",
    category: "Screens & TV",
    description:
      "Teletext page of colored blocks on black, where each change of color costs a character, with reception faults",
    filter: {
      ...teletext,
      options: {
        ...teletext.options,
        palette: {
          ...palettes.user,
          options: { colors: THEMES.TELETEXT_BBC_MICRO },
        },
      },
    },
  },
  {
    id: "thermal-camera",
    displayName: "Thermal camera",
    filter: thermalCamera,
    category: "Cameras & Imaging",
    description:
      "Visible-RGB luminance proxy—not emitted-IR temperature—through a low-resolution thermal-camera display",
  },
  {
    id: "thermal-printer",
    displayName: "Thermal printer",
    filter: thermalPrinter,
    category: "Print & Paper",
    description:
      "Direct-thermal receipt print with coherent line-head dots, density response, and edge fade",
  },
  {
    id: "ultrasound",
    displayName: "Ultrasound",
    filter: ultrasound,
    category: "Cameras & Imaging",
    description:
      "Scan by a curved probe, with the image as an impedance proxy: brighter places scatter more sound, edges facing the probe reflect it, and speckle widens with depth",
  },
  {
    id: "vhs-emulation",
    displayName: "VHS emulation",
    filter: vhs,
    category: "Screens & TV",
    description:
      "Worn VHS tape: tracking errors, flagging, picture bounce, smeared color and head-switching noise",
  },
  {
    id: "vhs-ntsc",
    displayName: "VHS / NTSC",
    filter: vhsNtsc,
    category: "Screens & TV",
    description:
      "Video tape and disc from the signal up: VHS, S-VHS, Betamax, Video8, Hi8, U-matic and LaserDisc, with dropouts and copies of copies",
  },
  {
    id: "vintage-tv",
    displayName: "Vintage TV",
    filter: vintageTV,
    category: "Screens & TV",
    description:
      "Conventional 525/625-line receiver with separate luma/chroma bandwidth, tuning error, vertical hold, interlaced raster, interference, and phosphor bloom",
  },
  {
    id: "wavelet-codec",
    displayName: "Wavelet Codec",
    filter: waveletCodec,
    category: "Screens & TV",
    description:
      "Blur, ripples and lost patches of JPEG 2000: the picture goes through its wavelet transform, and coefficients are rounded or dropped",
  },
  {
    id: "zx-spectrum",
    displayName: "ZX Spectrum",
    filter: zxSpectrum,
    category: "Screens & TV",
    description:
      "ZX Spectrum 256×192 bitmap constrained to one INK/PAPER pair and brightness bit per 8×8 cell",
  },
  {
    id: "motion-analysis",
    displayName: "Motion Analysis",
    filter: motionDetect,
    category: "Motion & Time",
    description:
      "Analyze motion against the background model or previous frame and render it as a mask, highlight, or persistent heatmap",
  },
  {
    id: "delay",
    displayName: "Delay",
    filter: delay,
    category: "Motion & Time",
    description: "Shows the video as it was some frames ago. On a branch it makes echoes",
  },
  {
    id: "long-exposure",
    displayName: "Long Exposure",
    filter: longExposure,
    category: "Cameras & Imaging",
    description:
      "Blend, average, or accumulate recent frames for ghost trails, slow-shutter smear, and long-exposure light painting",
  },
  {
    id: "phosphor-decay",
    displayName: "Phosphor decay",
    filter: phosphorDecay,
    category: "Screens & TV",
    description:
      "Refresh-aware phosphor persistence with measured P22 timing and explicit long-afterglow profiles",
  },

  // ── Blur & Edges ──
  {
    id: "deband",
    displayName: "Deband",
    filter: deband,
    category: "Blur & Edges",
    description: "Smooth gradient steps with edge protection and fine grain",
  },
  {
    id: "bilateral-blur",
    displayName: "Bilateral blur",
    filter: bilateralBlur,
    category: "Blur & Edges",
    description: "Edge-preserving smooth — blurs flat areas while keeping edges crisp",
  },
  {
    id: "bloom",
    displayName: "Bloom",
    filter: bloom,
    category: "Blur & Edges",
    description: "Add a soft glow around bright areas",
  },
  {
    id: "bokeh",
    displayName: "Bokeh",
    filter: bokeh,
    category: "Blur & Edges",
    description: "Out of focus: every point of light becomes the shape of the lens opening",
  },
  {
    id: "orton",
    displayName: "Orton",
    filter: orton,
    category: "Blur & Edges",
    description:
      "Dreamy photographic glow — screen-blends a blurred copy over the image for a painterly soft look",
  },
  {
    id: "halation",
    displayName: "Halation",
    filter: halation,
    category: "Cameras & Imaging",
    description:
      "Red glow around bright lights, as on film without an anti-halation layer, such as CineStill 800T",
  },
  {
    id: "convolve",
    displayName: "Convolve",
    filter: convolve,
    category: "Blur & Edges",
    description: "Apply a custom convolution kernel — blur, sharpen, emboss, and more",
  },
  {
    id: "convolve-edge-detection",
    displayName: "Convolve (edge detection)",
    category: "Blur & Edges",
    description: "Detect edges using a Laplacian convolution kernel",
    filter: {
      ...convolve,
      options: { ...convolve.options, kernel: LAPLACIAN_3X3 },
    },
  },
  {
    id: "dilate-erode",
    displayName: "Dilate / Erode",
    filter: morphology,
    category: "Blur & Edges",
    description: "Morphological operations — expand or shrink bright regions",
  },
  {
    id: "emboss",
    displayName: "Emboss",
    filter: emboss,
    category: "Blur & Edges",
    description: "Directional relief effect with adjustable light angle and blend",
  },
  {
    id: "gaussian-blur",
    displayName: "Gaussian blur",
    filter: gaussianBlur,
    category: "Blur & Edges",
    description: "Smooth the image with a Gaussian kernel — adjustable sigma",
  },
  {
    id: "median-filter",
    displayName: "Median filter",
    filter: medianFilter,
    category: "Blur & Edges",
    description:
      "Non-linear noise removal — replaces each pixel, or only specks, with the median of its neighborhood",
  },
  {
    id: "motion-blur",
    displayName: "Motion blur",
    filter: motionBlur,
    category: "Blur & Edges",
    description: "Directional blur simulating camera or object motion",
  },
  {
    id: "relief-map-faux-normal-lighting",
    displayName: "Relief Map / Faux Normal Lighting",
    filter: reliefMap,
    category: "Blur & Edges",
    description:
      "Treat luminance like a height field and relight it with directional faux-surface shading",
  },
  {
    id: "radial-blur",
    displayName: "Radial blur",
    filter: radialBlur,
    category: "Blur & Edges",
    description: "Zoom blur radiating from center — speed/motion effect",
  },
  {
    id: "sharpen",
    displayName: "Sharpen",
    filter: sharpen,
    category: "Blur & Edges",
    description: "Unsharp mask — enhance edges with adjustable strength and radius",
  },
  {
    id: "tilt-shift",
    displayName: "Tilt shift",
    filter: tiltShift,
    category: "Blur & Edges",
    description: "Miniature/toy camera effect — sharp focus band with progressive blur",
  },
  {
    id: "temporal-edge",
    displayName: "Temporal Edge",
    filter: temporalEdge,
    category: "Motion & Time",
    description: "Detect edges in time — moving edges glow, static edges invisible",
  },

  // ── Temporal ──
  {
    id: "after-image",
    displayName: "After-image",
    filter: afterImage,
    category: "Motion & Time",
    description:
      "What the eye has looked at leaves a ghost in the opposite color and brightness when it moves away",
  },
  {
    id: "scene-separation",
    displayName: "Scene Separation",
    filter: backgroundSubtraction,
    category: "Motion & Time",
    description:
      "Separate moving and static regions to isolate foreground, reconstruct the background, or freeze still parts of the scene",
  },
  {
    id: "chronophotography",
    displayName: "Chronophotography",
    filter: chronophotography,
    category: "Motion & Time",
    description: "Multiple ghosted exposures of moving subjects — stroboscopic photography",
  },
  {
    id: "freeze-frame-glitch",
    displayName: "Freeze frame glitch",
    filter: freezeFrameGlitch,
    category: "Glitch",
    description: "Random blocks freeze in time — corrupted buffer aesthetic",
  },
  {
    id: "motion-pixelate",
    displayName: "Motion pixelate",
    filter: motionPixelate,
    category: "Motion & Time",
    description: "Moving areas become pixelated — privacy or artistic motion effect",
  },
  {
    id: "pov-bands",
    displayName: "POV Bands",
    filter: povBands,
    category: "Motion & Time",
    description:
      "Show different recent moments across horizontal bands like a persistence-of-vision display",
  },
  {
    id: "slit-scan",
    displayName: "Slit scan",
    filter: slitScan,
    category: "Motion & Time",
    description: "Each column shows a different point in time — surreal temporal stretching",
  },
  {
    id: "stop-motion",
    displayName: "Stop Motion",
    filter: stopMotion,
    category: "Motion & Time",
    description: "Hold each frame for several beats to create a choppy stop-motion cadence",
  },
  {
    id: "aba-bounce",
    displayName: "ABA Bounce",
    filter: abaBounce,
    category: "Motion & Time",
    description:
      "Three-beat A-B-A cadence that snaps the third beat back to the first frame in the triplet",
  },
  {
    id: "aba-ghost",
    displayName: "ABA Ghost",
    filter: abaGhost,
    category: "Motion & Time",
    description:
      "Three-beat A-B-A cadence with a double-exposed third beat that ghosts the skipped frame against the first",
  },
  {
    id: "aba-rebound",
    displayName: "ABA Rebound",
    filter: abaRebound,
    category: "Motion & Time",
    description:
      "On the third beat, push motion away from the first frame in the triplet for a recoiling ABA judder",
  },
  {
    id: "strobe",
    displayName: "Strobe",
    filter: strobe,
    category: "Motion & Time",
    description: strobe.description,
  },
  {
    id: "flicker",
    displayName: "Flicker",
    filter: flicker,
    category: "Motion & Time",
    description: "Aggressive flicker/strobe filter with live ghosting and held-frame flash modes",
  },
  {
    id: "keyframe-smear",
    displayName: "Keyframe Smear",
    filter: keyframeSmear,
    category: "Motion & Time",
    description:
      "Capture sparse keyframes and drag them through in-between frames for compressed temporal smearing",
  },
  {
    id: "ink-drying",
    displayName: "Ink Drying",
    filter: temporalInkDrying,
    category: "Paint & Drawing",
    description: "Fresh dark marks stay wet, bleed slightly, and then dry back toward the page",
  },
  {
    id: "time-median",
    displayName: "Time Median",
    filter: temporalMedian,
    category: "Motion & Time",
    description:
      "Per-pixel median across recent frames to suppress brief motion and flicker while preserving stable structure",
  },
  {
    id: "temporal-aa",
    displayName: "Temporal AA",
    filter: temporalAA,
    category: "Motion & Time",
    description:
      "Blend previous output into the current frame with neighborhood color clamping — temporal anti-aliasing that smooths flicker and shimmer without ghosting",
  },
  {
    id: "color-cycle",
    displayName: "Color Cycle",
    filter: temporalColorCycle,
    category: "Motion & Time",
    description: "Hue rotates over time — moving areas cycle faster into rainbow trails",
  },
  {
    id: "poster-hold",
    displayName: "Poster Hold",
    filter: temporalPosterHold,
    category: "Motion & Time",
    description:
      "Posterized tone bands update with hysteresis so broad regions hold before snapping to new values",
  },
  {
    id: "motion-relief",
    displayName: "Motion Relief",
    filter: temporalRelief,
    category: "Motion & Time",
    description: "Turn recent change history into embossed grayscale relief shading",
  },
  {
    id: "time-mosaic",
    displayName: "Time mosaic",
    filter: timeMosaic,
    category: "Motion & Time",
    description: "Tiles update at different rates — staggered surveillance-wall aesthetic",
  },
  {
    id: "infinite-call-windows",
    displayName: "Infinite call windows",
    filter: infiniteCallWindows,
    category: "Motion & Time",
    description: "Recursive video-call panes with digital UI chrome and compression-style decay",
  },
  {
    id: "video-feedback",
    displayName: "Video feedback",
    filter: videoFeedback,
    category: "Motion & Time",
    description: "Camera-at-monitor effect — infinite recursive tunnels and fractal patterns",
  },
  {
    id: "wake-turbulence",
    displayName: "Wake turbulence",
    filter: wakeTurbulence,
    category: "Motion & Time",
    description: "Moving objects leave rippling distortion — heat shimmer effect",
  },

  // ── Advanced ──
  {
    id: "cellular-automata",
    displayName: "Cellular automata",
    filter: cellularAutomata,
    category: "Advanced",
    description: "Conway's Game of Life and other rulesets applied to the image — animatable",
  },
  {
    id: "reaction-diffusion",
    displayName: "Reaction-Diffusion",
    filter: reactionDiffusion,
    category: "Advanced",
    description:
      "Gray-Scott reaction-diffusion seeded from image luminance — spots, stripes, coral, mitosis, labyrinth Turing patterns grow out of the picture",
  },
  {
    id: "stable-fluids",
    displayName: "Stable Fluids",
    filter: stableFluids,
    category: "Advanced",
    description:
      "Stam-style semi-Lagrangian fluid advection — smoke flows along the image's edges, picking up gradients as forcing each frame",
  },
  {
    id: "caustics",
    displayName: "Caustics",
    filter: caustics,
    category: "3D & Light",
    description:
      "Refract light through the image as through a glass surface — bright caustic webs where gradients converge, shadows where they diverge",
  },
  {
    id: "relight",
    displayName: "Relight",
    filter: relight,
    category: "3D & Light",
    description: "Lights the picture anew with lamps you can move, with shadows and shine",
  },
  {
    id: "depth-map",
    displayName: "Depth Map",
    filter: depthMap,
    category: "3D & Light",
    description: "Guesses how near everything is from its outlines, and shows near as bright",
  },
  {
    id: "normal-map",
    displayName: "Normal Map",
    filter: normalMap,
    category: "3D & Light",
    description: "Shows which way each place faces as colors, for games and 3D programs",
  },
  {
    id: "heightfield-raymarch",
    displayName: "Heightfield Raymarch",
    filter: heightfieldRaymarch,
    category: "3D & Light",
    description: "Ray-march image luminance as a deep, self-shadowing 2.5D relief",
  },
  {
    id: "silhouette-extrusion",
    displayName: "Silhouette Extrusion",
    filter: silhouetteExtrusion,
    category: "3D & Light",
    description: "Ray-trace a luminance or alpha silhouette into a bevelled 3D slab",
  },
  {
    id: "voxel-landscape",
    displayName: "Voxel Landscape",
    filter: voxelLandscape,
    category: "3D & Light",
    description: "Raycast source-colored voxel columns into a tiny image-derived landscape",
  },
  {
    id: "liquid-glass",
    displayName: "Liquid Glass",
    filter: liquidGlass,
    category: "3D & Light",
    description: "Clear glass that bends, magnifies and tints the image behind it",
  },
  {
    id: "glass-surface",
    displayName: "Glass Surface",
    filter: glassSurface,
    category: "3D & Light",
    description: "Trace refracted rays through image-shaped animated glass and droplets",
  },
  {
    id: "relief-reflections",
    displayName: "Relief Reflections",
    filter: reliefReflections,
    category: "3D & Light",
    description: "Trace screen-space reflections across a luminance-derived relief surface",
  },
  {
    id: "volumetric-light",
    displayName: "Volumetric Light",
    filter: volumetricLight,
    category: "3D & Light",
    description: "Integrate bright source pixels through animated fog into volumetric light shafts",
  },
  {
    id: "sdf-melt",
    displayName: "SDF Melt",
    filter: sdfMelt,
    category: "3D & Light",
    description: "Inflate, erode, and melt a source-derived signed-distance silhouette",
  },
  {
    id: "sdf-boolean-sculpt",
    displayName: "SDF Boolean Sculpt",
    filter: sdfBooleanSculpt,
    category: "3D & Light",
    description:
      "Sculpt a source silhouette with analytic SDF union, intersection, subtraction, and smooth blending",
  },
  {
    id: "fractal-portal",
    displayName: "Fractal Portal",
    filter: fractalPortal,
    category: "3D & Light",
    description: "Sphere-trace a Mandelbulb or Julia bulb textured by the source image",
  },
  {
    id: "path-traced-diorama",
    displayName: "Path-Traced Diorama",
    filter: pathTracedDiorama,
    category: "3D & Light",
    description:
      "Progressively path-trace the source as a framed image inside a softly lit miniature room",
  },
  {
    id: "luminance-caverns",
    displayName: "Luminance Caverns",
    filter: luminanceCaverns,
    category: "3D & Light",
    description: "Fly through glowing cavern walls carved and colored by the source image",
  },
  {
    id: "black-hole-lens",
    displayName: "Black Hole Lens",
    filter: blackHoleLens,
    category: "3D & Light",
    description: "Bend source-image rays around an event horizon and glowing accretion disc",
  },
  {
    id: "thin-film-iridescence",
    displayName: "Thin-Film Iridescence",
    filter: thinFilmIridescence,
    category: "3D & Light",
    description:
      "Simulate wavelength-dependent soap, oil, shell, and holographic-film interference",
  },
  {
    id: "subsurface-wax",
    displayName: "Subsurface Wax",
    filter: subsurfaceWax,
    category: "3D & Light",
    description: "Diffuse light beneath the source surface like wax, skin, jade, or stained resin",
  },
  {
    id: "cone-traced-ao",
    displayName: "Cone-Traced AO",
    filter: coneTracedAO,
    category: "3D & Light",
    description: "Horizon-trace a luminance heightfield to deepen creases and contact shadows",
  },
  {
    id: "chromatic-prism-tracer",
    displayName: "Chromatic Prism Tracer",
    filter: chromaticPrismTracer,
    category: "3D & Light",
    description: "Trace separate red, green, and blue rays through a virtual triangular prism",
  },
  {
    id: "portal-hall",
    displayName: "Portal Hall",
    filter: portalHall,
    category: "3D & Light",
    description: "Travel through a source-textured corridor of twisting, scale-changing portals",
  },
  {
    id: "image-fossil",
    displayName: "Image Fossil",
    filter: imageFossil,
    category: "3D & Light",
    description:
      "Compress source structure into cracked sediment, mineral veins, and fossil relief",
  },
  {
    id: "volumetric-cloud-sculpture",
    displayName: "Volumetric Cloud Sculpture",
    filter: volumetricCloudSculpture,
    category: "3D & Light",
    description:
      "Integrate source luminance and color into an animated three-dimensional cloud statue",
  },
  {
    id: "raymarched-maze",
    displayName: "Raymarched Maze",
    filter: raymarchedMaze,
    category: "3D & Light",
    description:
      "Navigate a connected procedural maze with source-textured walls and an exit beacon",
  },
  {
    id: "color-gradient-noise",
    displayName: "Color gradient noise",
    filter: colorGradientNoise,
    category: "Advanced",
    description: "Perlin noise mapped to a two-color gradient, blended with the input image",
  },
  {
    id: "displacement-map-xy",
    displayName: "Displacement map XY",
    filter: displacementMapXY,
    category: "Distort",
    description: "Use separate R/G channels as X/Y displacement maps for organic warping",
  },
  {
    id: "flow-field",
    displayName: "Flow field",
    filter: flowField,
    category: "Distort",
    description: "Displace pixels along curl noise streamlines for organic swirling patterns",
  },
  {
    id: "frequency-filter",
    displayName: "Frequency Filter",
    filter: frequencyFilter,
    category: "Advanced",
    description: "Approximate low, high, or band-pass image frequencies in the spatial domain",
  },
  {
    id: "fft-bandpass",
    displayName: "FFT Bandpass",
    filter: fftBandpass,
    category: "Advanced",
    description: "Real 2D FFT low/high/band-pass — radial frequency mask, not a blur proxy",
  },
  {
    id: "fft-phase-scramble",
    displayName: "FFT Phase Scramble",
    filter: fftPhaseScramble,
    category: "Advanced",
    description:
      "Randomise 2D FFT phase while keeping magnitude — same spectral energy, scrambled geometry",
  },
  {
    id: "fft-radial-notch",
    displayName: "FFT Radial Notch",
    filter: fftRadialNotch,
    category: "Advanced",
    description:
      "Zero out a circular ring in the 2D FFT — kills periodic patterns (scan lines, dot screens, weaves)",
  },
  {
    id: "fft-spectral-gate",
    displayName: "FFT Spectral Gate",
    filter: fftSpectralGate,
    category: "Advanced",
    description:
      "Keep only frequency bins above a magnitude threshold — frequency-domain denoise that preserves dominant structure",
  },
  {
    id: "fft-magnitude-plot",
    displayName: "FFT Magnitude Plot",
    filter: fftMagnitudePlot,
    category: "Advanced",
    description: "Log-magnitude visualisation of the 2D FFT — DC centred, false-colour",
  },
  {
    id: "fft-phase-plot",
    displayName: "FFT Phase Plot",
    filter: fftPhasePlot,
    category: "Advanced",
    description: "Hue-mapped phase of the 2D FFT",
  },
  {
    id: "fft-butterfly-plot",
    displayName: "FFT Butterfly Plot",
    filter: fftButterflyPlot,
    category: "Advanced",
    description:
      "Render the FFT at any intermediate pipeline stage — watch the spatial image crystallise into its Fourier representation",
  },
  {
    id: "fft-dephase",
    displayName: "FFT Dephase",
    filter: fftDephase,
    category: "Advanced",
    description:
      "Align the phases of the image frequencies to form a centered, symmetric halo while keeping their magnitudes",
  },
  {
    id: "fft-angular-wedge",
    displayName: "FFT Angular Wedge",
    filter: fftAngularWedge,
    category: "Advanced",
    description:
      "Keep or kill FFT bins within a wedge of angles — isolates or removes directional patterns (horizontal lines, diagonal weaves, etc.)",
  },
  {
    id: "fft-component-plot",
    displayName: "FFT Component Plot",
    filter: fftComponentPlot,
    category: "Advanced",
    description:
      "Diverging-colormap plot of the FFT's real or imaginary component — reveals even/odd symmetry in the source",
  },
  {
    id: "fft-phase-only",
    displayName: "FFT Phase Only",
    filter: fftPhaseOnly,
    category: "Advanced",
    description:
      "Keep FFT phase, replace all magnitudes with a constant — classic demo that phase carries structure",
  },
  {
    id: "fft-homomorphic",
    displayName: "FFT Homomorphic",
    filter: fftHomomorphic,
    category: "Advanced",
    description:
      "Flatten uneven illumination while boosting local contrast — log(image) → FFT → high-freq emphasis → IFFT → exp",
  },
  {
    id: "fft-radial-profile",
    displayName: "FFT Radial Profile",
    filter: fftRadialProfile,
    category: "Advanced",
    description:
      "1D graph of angular-averaged power spectrum vs spatial frequency — natural images show 1/f slope",
  },
  {
    id: "fft-cepstrum",
    displayName: "FFT Cepstrum",
    filter: fftCepstrum,
    category: "Advanced",
    description:
      "Cepstrum = IFFT(log |FFT|). Repeating patterns / echoes show up as bright points, farther from the centre the longer their spatial period",
  },
  {
    id: "fft-polar-heatmap",
    displayName: "FFT Polar Heatmap",
    filter: fftPolarHeatmap,
    category: "Advanced",
    description:
      "FFT magnitude on a polar disc — directional streaks become spokes, periodic patterns become rings",
  },
  {
    id: "fft-deconvolve",
    displayName: "FFT Deconvolve",
    filter: fftDeconvolve,
    category: "Advanced",
    description:
      "Wiener deconvolution against a built-in Gaussian or motion-blur kernel — undoes blur",
  },
  {
    id: "fractal",
    displayName: "Fractal",
    filter: fractal,
    category: "Advanced",
    description: "Render Mandelbrot or Julia set fractals, optionally colored from the input image",
  },
  {
    id: "noise-generator",
    displayName: "Noise generator",
    filter: noiseGenerator,
    category: "Advanced",
    description: "Procedural noise patterns — Perlin, Simplex, or Worley — mixable with the input",
  },
  {
    id: "motion-vectors",
    displayName: "Motion Vectors",
    filter: motionVectors,
    category: "Motion & Time",
    description:
      "Estimate local motion between frames and render stable arrows, trails, or heat overlays for debugging and stylized analysis",
  },
  {
    id: "custom-shader",
    displayName: "Custom shader",
    filter: customShader,
    category: "Advanced",
    description: "Write a single-pass GPU effect with clock, signal and feedback controls",
  },
  {
    id: "program",
    displayName: "Program",
    category: "Advanced",
    description: "Write custom pixel-manipulation code in a built-in editor",
    filter: withPaletteLevels(program, 256),
  },
  {
    id: "toy-bricks",
    displayName: "Toy Bricks",
    filter: toyBricks,
    category: "Nature & Materials",
    description: "Build the picture from plastic bricks with round studs",
  },
  {
    id: "knitted",
    displayName: "Knitted",
    filter: knitted,
    category: "Nature & Materials",
    description: "Knit the picture from rows of yarn stitches",
  },
  {
    id: "woven-cloth",
    displayName: "Woven Cloth",
    filter: wovenCloth,
    category: "Nature & Materials",
    description: "Weave the picture from crossing threads",
  },
  {
    id: "sequins",
    displayName: "Sequins",
    filter: sequins,
    category: "Nature & Materials",
    description: "Cover the picture in overlapping sequins that catch the light",
  },
  {
    id: "pin-art",
    displayName: "Pin Art",
    filter: pinArt,
    category: "Nature & Materials",
    description: "Press the picture into a toy of metal pins",
  },
  {
    id: "perforated-metal",
    displayName: "Perforated Metal",
    filter: perforatedMetal,
    category: "Nature & Materials",
    description: "Show the picture as light through holes in a metal sheet",
  },
  {
    id: "layered-paper",
    displayName: "Layered Paper",
    filter: layeredPaper,
    category: "Nature & Materials",
    description: "Cut the picture from stacked sheets of paper that cast shadows",
  },
  {
    id: "guilloche",
    displayName: "Guilloché",
    filter: guilloche,
    category: "Print & Paper",
    description: "Engrave the picture with the woven curves of a banknote",
  },
  {
    id: "spiral-line",
    displayName: "Spiral Line",
    filter: spiralLine,
    category: "Paint & Drawing",
    description: "Draw the picture as one spiral line that swells in the dark",
  },
  {
    id: "truchet-tiles",
    displayName: "Truchet Tiles",
    filter: truchetTiles,
    category: "Stylize",
    description: "Draw the picture with quarter-circle tiles that join into loops",
  },
  {
    id: "seven-segment",
    displayName: "Seven-Segment",
    filter: sevenSegment,
    category: "Screens & TV",
    description: "Show the picture on rows of seven-segment number displays",
  },
  {
    id: "autostereogram",
    displayName: "Autostereogram",
    filter: autostereogram,
    category: "Print & Paper",
    description: "Hide the picture's shapes in a pattern that turns 3D when you relax your eyes",
  },
  {
    id: "chladni-plate",
    displayName: "Chladni Plate",
    filter: chladniPlate,
    category: "Nature & Materials",
    description: "Shake sand on a ringing plate into patterns that carry the picture",
  },
  {
    id: "iron-filings",
    displayName: "Iron Filings",
    filter: ironFilings,
    category: "Nature & Materials",
    description: "Draw with iron filings that line up around the shapes like a magnetic field",
  },
  {
    id: "raked-sand",
    displayName: "Raked Sand",
    filter: rakedSand,
    category: "Nature & Materials",
    description: "Rake the picture into the sand of a zen garden",
  },
  {
    id: "rain-on-glass",
    displayName: "Rain on Glass",
    filter: rainOnGlass,
    category: "Nature & Materials",
    description: "Look at the picture through a wet window with drops running down",
  },
  {
    id: "frost",
    displayName: "Frost",
    filter: frost,
    category: "Nature & Materials",
    description: "Grow ice crystals over the picture from the edges in",
  },
  {
    id: "kintsugi",
    displayName: "Kintsugi",
    filter: kintsugi,
    category: "Nature & Materials",
    description: "Break the picture like pottery and mend it with gold",
  },
  {
    id: "bubble-wrap",
    displayName: "Bubble Wrap",
    filter: bubbleWrap,
    category: "Nature & Materials",
    description: "Put the picture under a sheet of bubble wrap",
  },
  {
    id: "chalkboard",
    displayName: "Chalkboard",
    filter: chalkboard,
    category: "Paint & Drawing",
    description: "Sketch the picture in chalk on a school blackboard",
  },
  {
    id: "color-e-paper",
    displayName: "Color E-Paper",
    filter: colorEpaper,
    category: "Screens & TV",
    description:
      "Color e-paper seen from close by, with the dots of gray ink under a printed color filter",
  },
  {
    id: "plasma-display",
    displayName: "Plasma Display",
    filter: plasmaDisplay,
    category: "Screens & TV",
    description:
      "An early plasma TV: light in eight pulses, with false contours on motion and noise in the dark",
  },
  {
    id: "split-flap-board",
    displayName: "Split-Flap Board",
    filter: splitFlap,
    category: "Screens & TV",
    description: "A departures board of falling cards that show the picture in letters or colors",
  },
  {
    id: "technicolor",
    displayName: "Technicolor",
    filter: technicolor,
    category: "Cameras & Imaging",
    description:
      "Three black and white strips printed over each other in cyan, magenta and yellow dye",
  },
  {
    id: "led-wall",
    displayName: "LED Wall",
    filter: ledWall,
    category: "Screens & TV",
    description:
      "A video wall filmed by a camera, with moiré, dark rolling bands and uneven panels",
  },
  {
    id: "slide-projector",
    displayName: "Slide Projector",
    filter: slideProjector,
    category: "Cameras & Imaging",
    description: "A color slide thrown on the wall, with a hot lamp, soft edges and dust",
  },
  {
    id: "speed-lines",
    displayName: "Speed Lines",
    filter: speedLines,
    category: "Stylize",
    description: "Rush lines around a point as in manga and anime, with impact frames",
  },
  {
    id: "manga-page",
    displayName: "Manga Page",
    filter: mangaPage,
    category: "Print & Paper",
    description: "Ink lines, solid blacks and sheets of screentone, cut into the panels of a page",
  },
  {
    id: "anime-sparkles",
    displayName: "Anime Sparkles",
    filter: animeSparkles,
    category: "Stylize",
    description: "Twinkling stars on what is bright, and soft disks of light",
  },
  {
    id: "fluted-glass",
    displayName: "Fluted Glass",
    filter: flutedGlass,
    category: "Distort",
    description: "Look through a pane of ribbed glass that repeats and stretches what is behind it",
  },
  {
    id: "ocean",
    displayName: "Ocean",
    filter: ocean,
    category: "Nature & Materials",
    description: "A sea that rolls in front of the picture and mirrors it",
  },
  {
    id: "fire",
    displayName: "Fire",
    filter: fire,
    category: "Nature & Materials",
    description:
      "Sets the picture on fire, with flames that rise from what is bright, from the outlines or from the ground",
  },
  {
    id: "volumetric-clouds",
    displayName: "Volumetric Clouds",
    filter: volumetricClouds,
    category: "Nature & Materials",
    description: "A sky of drifting clouds with depth, lit by a sun you can move",
  },
  {
    id: "rolling-fog",
    displayName: "Rolling Fog",
    filter: rollingFog,
    category: "Nature & Materials",
    description: "Fog that drifts through the picture and hides what is far away",
  },
  {
    id: "thunderstorm",
    displayName: "Thunderstorm",
    filter: thunderstorm,
    category: "Nature & Materials",
    description: "Darkens the picture under storm clouds, with rain and lightning that lights it",
  },
  {
    id: "aurora",
    displayName: "Aurora",
    filter: aurora,
    category: "Nature & Materials",
    description: "Curtains of northern lights over a night version of the picture",
  },
  {
    id: "snowfall",
    displayName: "Snowfall",
    filter: snowfall,
    category: "Nature & Materials",
    description: "Snow that falls in front of the picture and settles on what faces up",
  },
  {
    id: "underwater",
    displayName: "Underwater",
    filter: underwater,
    category: "Nature & Materials",
    description: "Sinks the picture into the sea, with sunbeams, dancing light and bubbles",
  },
  {
    id: "heat-haze",
    displayName: "Heat Haze",
    filter: heatHaze,
    category: "Distort",
    description: "Air that shimmers over hot ground, or over whatever glows in the picture",
  },
  {
    id: "print-gallery",
    displayName: "Print Gallery",
    filter: printGallery,
    category: "Distort",
    description:
      "The picture within itself without end, turned so that one round leads into the next copy",
  },
  {
    id: "page-curl",
    displayName: "Page Curl",
    filter: pageCurl,
    category: "Distort",
    description: "Peel the picture off from a corner like the page of a book",
  },
  {
    id: "macroblock-smear",
    displayName: "Macroblock Smear",
    filter: macroblockSmear,
    category: "Glitch",
    description:
      "A damaged video stream: blocks slide along old motion and drag the picture with them",
  },
  {
    id: "stencil-spray",
    displayName: "Stencil Spray",
    filter: stencilSpray,
    category: "Paint & Drawing",
    description: "Spray the picture on a wall through cut stencils, with mist and drips",
  },
  {
    id: "ferrofluid",
    displayName: "Ferrofluid",
    filter: ferrofluid,
    category: "Nature & Materials",
    description: "Magnetic liquid that rises in glossy spikes where the picture is dark",
  },
  {
    id: "handheld-lcd",
    displayName: "Handheld LCD",
    filter: handheldLcd,
    category: "Screens & TV",
    description:
      "In the style of a pocket game of the eighties: shapes of liquid crystal that are only on or off",
  },
  {
    id: "pinhole-camera",
    displayName: "Pinhole Camera",
    filter: pinholeCamera,
    category: "Cameras & Imaging",
    description:
      "A photo from a box with a hole: evenly soft, dark at the edges, with leaked light",
  },
  {
    id: "film-stock",
    displayName: "Film Stock",
    filter: filmStock,
    category: "Cameras & Imaging",
    description:
      "Negative, slide and black and white film, with grain that depends on the size of the film",
  },
  {
    id: "ccd-camera",
    displayName: "CCD Camera",
    filter: ccdCamera,
    category: "Cameras & Imaging",
    description:
      "Small digital camera of around 2000: clipped lights, streaks, noise and hard sharpening",
  },
  {
    id: "autochrome",
    displayName: "Autochrome",
    filter: autochrome,
    category: "Cameras & Imaging",
    description:
      "Color photo on glass from 1907, made of dyed starch grains with soot between them",
  },
  {
    id: "wet-plate",
    displayName: "Wet Plate",
    filter: wetPlate,
    category: "Cameras & Imaging",
    description:
      "Tintype, ambrotype or albumen print, which sees only blue light and shows the hand that poured it",
  },
  {
    id: "two-color-cinema",
    displayName: "Two-Color Cinema",
    filter: twoColorCinema,
    category: "Cameras & Imaging",
    description: "Early color film with only red and green, which part at the edges of what moves",
  },
  {
    id: "storage-tube",
    displayName: "Storage Tube",
    filter: storageTube,
    category: "Screens & TV",
    description:
      "1970s graphics terminal that keeps every line until the screen flashes and clears",
  },
  {
    id: "event-camera",
    displayName: "Event Camera",
    filter: eventCamera,
    category: "Cameras & Imaging",
    description: "Sensor that sees only change: a pixel fires when its light rises or falls enough",
  },
  {
    id: "satellite-radar",
    displayName: "Satellite Radar",
    filter: satelliteRadar,
    category: "Cameras & Imaging",
    description: "Radar from orbit: slopes that lean toward the satellite, shadows and speckle",
  },
  {
    id: "survey-map",
    displayName: "Survey Map",
    filter: surveyMap,
    category: "Print & Paper",
    description:
      "Draw the picture as a printed map: hachures, contours, layer tints, a sea chart and more",
  },
  {
    id: "city-map",
    displayName: "City Map",
    filter: cityMap,
    category: "Print & Paper",
    description:
      "Streets over the picture: pop with pink motorways, neon, pastel beach, street atlas or early web map",
  },
  {
    id: "retro-pattern",
    displayName: "Retro Pattern",
    filter: retroPattern,
    category: "Stylize",
    description: "Tones as Memphis laminate, a 1990s paper cup or an arcade carpet",
  },
  {
    id: "fine-print",
    displayName: "Fine Print",
    filter: finePrint,
    category: "Print & Paper",
    description:
      "Photogravure, rotogravure, collotype, lithograph or aquatint, with their own grain",
  },
  {
    id: "byzantine-mosaic",
    displayName: "Byzantine Mosaic",
    filter: byzantineMosaic,
    category: "Nature & Materials",
    description: "Glass and gold stones in rows that follow the shapes",
  },
  {
    id: "neoplastic-grid",
    displayName: "Neoplastic Grid",
    filter: neoplasticGrid,
    category: "Paint & Drawing",
    description: "Planes of red, yellow, blue and white between black lines",
  },
  {
    id: "linocut",
    displayName: "Linocut",
    filter: linocut,
    category: "Print & Paper",
    description: "Print the picture from carved lino blocks, one for each ink",
  },
  {
    id: "folded-poster",
    displayName: "Folded Poster",
    filter: foldedPoster,
    category: "Print & Paper",
    description:
      "A poster that was folded and kept in a pocket: creases, worn corners and uneven light",
  },
  {
    id: "broken-screen",
    displayName: "Broken Screen",
    filter: brokenScreen,
    category: "Glitch",
    description:
      "A dropped phone: cracks from the point of impact, shifted splinters and dead lines",
  },
  {
    id: "hologram",
    displayName: "Hologram",
    filter: hologram,
    category: "Screens & TV",
    description:
      "A hologram from science fiction: a flickering blue projection with scan lines and dropouts",
  },
  {
    id: "circuit-board",
    displayName: "Circuit Board",
    filter: circuitBoard,
    category: "Nature & Materials",
    description: "Etch the picture in copper traces, pads and chips on a circuit board",
  },
  {
    id: "mirror-ball",
    displayName: "Mirror Ball",
    filter: mirrorBall,
    category: "Distort",
    description:
      "A ball of little mirrors that shows the picture in pieces and throws spots of light",
  },
  {
    id: "crayon",
    displayName: "Crayon",
    filter: crayon,
    category: "Paint & Drawing",
    description: "Color the picture in with wax crayons on rough paper",
  },
  {
    id: "brush-strokes",
    displayName: "Brush Strokes",
    filter: brushStrokes,
    category: "Paint & Drawing",
    description: "Paint the picture over, from broad strokes to fine ones that follow the shapes",
  },
  {
    id: "impasto",
    displayName: "Impasto",
    filter: impasto,
    category: "Paint & Drawing",
    description: "Thick paint laid on with a brush or a knife, whose ridges catch the light",
  },
  {
    id: "starry-swirls",
    displayName: "Starry Swirls",
    filter: starrySwirls,
    category: "Paint & Drawing",
    description:
      "Short curling strokes that stream round the shapes and through the sky like Van Gogh's",
  },
  {
    id: "watercolor",
    displayName: "Watercolor",
    filter: watercolor,
    category: "Paint & Drawing",
    description: "Washes of thin paint that dry darker at the edge, bloom, and settle in the paper",
  },
  {
    id: "pointillism",
    displayName: "Pointillism",
    filter: pointillism,
    category: "Paint & Drawing",
    description: "Dots of pure color that mix in the eye, as Seurat painted",
  },
  {
    id: "soft-pastel",
    displayName: "Soft Pastel",
    filter: softPastel,
    category: "Paint & Drawing",
    description: "Broad dusty strokes of chalk pastel on tinted paper that shows between them",
  },
  {
    id: "cubist",
    displayName: "Cubist",
    filter: cubist,
    category: "Paint & Drawing",
    description:
      "Break the picture into tilted planes, each seen from its own side and shaded on its own",
  },
  {
    id: "ukiyo-e",
    displayName: "Ukiyo-e",
    filter: ukiyoE,
    category: "Paint & Drawing",
    description:
      "A Japanese woodblock print: flat faded colors, a fine key line, wood grain and a graded sky",
  },
  {
    id: "gold-leaf",
    displayName: "Gold Leaf",
    filter: goldLeaf,
    category: "Paint & Drawing",
    description:
      "Gild the light or the dark parts and set them with spirals, blocks and colored rings, as Klimt did",
  },
  {
    id: "fresco",
    displayName: "Fresco",
    filter: fresco,
    category: "Paint & Drawing",
    description:
      "An old wall painting: faded earth colors on cracked plaster that flakes off in places",
  },
  {
    id: "edge-aware-dither",
    displayName: "Edge-aware Dither",
    filter: edgeDither,
    category: "Dithering",
    description: "Quiet ordered dots near sharp outlines",
  },
  {
    id: "cluster-quantize",
    displayName: "Cluster Quantize",
    filter: clusterQuantize,
    category: "Dithering",
    description: "Group adjacent colors across the image or use tile palette restriction",
  },
  {
    id: "palette-optimizer",
    displayName: "Palette Optimizer",
    filter: paletteOptimizer,
    category: "Dithering",
    description: "Reduce placements with Wplace or custom costs, or use orphan pixel cleanup",
  },
  {
    id: "optical-flow-trails",
    displayName: "Optical Flow Trails",
    filter: opticalTrails,
    category: "Motion & Time",
    description: "Carry color along moving edges or paint in place with Motion Brush",
  },
  {
    id: "falling-sand",
    displayName: "Falling Sand",
    filter: fallingSand,
    category: "Nature & Materials",
    description: "Bright grains slide and pile up in darker areas",
  },
  {
    id: "beat-slicer",
    displayName: "Beat Slicer",
    filter: beatSlicer,
    category: "Motion & Time",
    description: "Repeat, reverse or shuffle short slices of video in rhythm",
  },
] satisfies FilterListEntry[];

/**
 * A named version, such as one with the palette of a Game Boy, starts from its own options. The
 * defaults it inherits are those of the plain filter, and would undo what makes it that version.
 */
const prepareEntry = (entry: FilterListEntry): FilterListEntry => {
  const { filter } = entry;
  // On the filter itself, as a chain holds that and shows what it does.
  filter.description ??= entry.description;
  if (!filter.options || filter.options === filter.defaults) return entry;
  return { ...entry, filter: { ...filter, defaults: { ...filter.defaults, ...filter.options } } };
};
export const filterList = catalog.map(prepareEntry);
export const archivedFilters = archivedCatalog.map(prepareEntry);
const registered = [...filterList, ...archivedFilters];

// Worker lookup and saved-state deserialization both resolve filters by
// `filter.name`, so derive the registry from the same list the UI uses.
// This keeps the browser picker and worker execution path in sync.
export const filterIndex = registered.reduce(
  (acc, entry) => {
    // Several catalog rows are presets of the same underlying algorithm. Keep
    // the first (canonical) definition for name-based library/worker lookup;
    // preset-specific options travel with the chain entry itself.
    if (!acc[entry.filter.name]) acc[entry.filter.name] = entry.filter;
    return acc;
  },
  {} as Record<string, FilterDefinition>,
);

// Match by implementation identity so catalog presets and direct imports share
// requirements, without treating an unrelated custom filter with the same name
// as a built-in. Built-ins declare any history they consume; otherwise none is needed.
const noHistory: Readonly<FilterHistory> = Object.freeze({});
const builtinHistory = new Map(
  registered.map(({ filter }) => [filter.func, filter.history ?? noHistory]),
);
const allHistory: Readonly<FilterHistory> = Object.freeze({
  prevInput: true,
  prevOutput: true,
  ema: true,
});
export const getFilterHistory = (
  filter: FilterDefinition,
  options?: Record<string, unknown>,
): Readonly<FilterHistory> => {
  if (options) {
    if (filter.usesHistory?.(options) === false) return noHistory;
    if (filter.historyFor) return filter.historyFor(options);
  }
  return filter.history ?? builtinHistory.get(filter.func) ?? allHistory;
};

export { hasTemporalBehavior };

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    import.meta.hot!.invalidate();
  });
}
