// Camera Studio - config.js
// Fixed settings: library addresses, speed profiles, mood list, storage keys
// (All files share one global scope and load in the order listed in index.html.)
'use strict';

// =========================================================================
// 1. CONSTANTS & CONFIGURATION
// =========================================================================
const FACE_API_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.min.js';
const COCO_SSD_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js';
const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/';
const DB_NAME = 'CameraStudioDB';
const DB_VERSION = 1;
const DB_STORE = 'profiles';
const TOTAL_MODEL_COUNT = 8;

const STORAGE_KEYS = {
    PROFILES_FALLBACK: 'camera_studio_face_profiles_v1',
    LAUGH_BEST: 'camera_studio_laugh_best_v1',
    BLINK_BEST: 'camera_studio_blink_best_v1',
    STARTUP_DEFAULTS: 'camera_studio_desktop_defaults_v2',
    FRAME_LAYOUT: 'camera_studio_frame_layout_v1'
};

// v19: camera frame shapes (width / height). "auto" follows the real camera picture.
const FRAME_SHAPES = { 'auto': 0, '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '3:4': 3 / 4, '9:16': 9 / 16 };

const PROFILE_PALETTE = [
    { bg: '#d97706', border: '#fbbf24' },
    { bg: '#059669', border: '#34d399' },
    { bg: '#0284c7', border: '#38bdf8' },
    { bg: '#7c3aed', border: '#a78bfa' },
    { bg: '#db2777', border: '#f472b6' },
    { bg: '#ea580c', border: '#fb923c' },
    { bg: '#0d9488', border: '#2dd4bf' },
    { bg: '#4f46e5', border: '#818cf8' }
];

const MOOD_CONFIG = {
    happy:     { label: 'Smiling',   emoji: '😊', bg: '#d97706', core: true,  isSmiling: true,  vibe: 'Guess: Really happy & upbeat' },
    neutral:   { label: 'Neutral',   emoji: '😐', bg: '#475569', core: true,  isSmiling: false, vibe: 'Guess: Calm & focused' },
    surprised: { label: 'Surprised', emoji: '😮', bg: '#0284c7', core: true,  isSmiling: false, vibe: 'Guess: Surprised / intrigued' },
    sad:       { label: 'Sad',       emoji: '😢', bg: '#2563eb', core: true,  isSmiling: false, vibe: 'Guess: Feeling down or thoughtful' },
    angry:     { label: 'Angry',     emoji: '😠', bg: '#dc2626', core: true,  isSmiling: false, vibe: 'Guess: Tense or frustrated' },
    fearful:   { label: 'Fearful',   emoji: '😨', bg: '#7c3aed', core: true,  isSmiling: false, vibe: 'Guess: Uneasy or startled' },
    disgusted: { label: 'Disgusted', emoji: '😒', bg: '#65a30d', core: true,  isSmiling: false, vibe: 'Guess: Unimpressed or annoyed' },
    sleepy:    { label: 'Sleepy',    emoji: '😴', bg: '#6d28d9', core: false, isSmiling: false, vibe: 'Guess: Low energy / sleepy' },
    winking:   { label: 'Winking',   emoji: '😉', bg: '#9333ea', core: false, isSmiling: false, vibe: 'Guess: Playful & cheeky' },
    yawning:   { label: 'Yawning',   emoji: '🥱', bg: '#7e22ce', core: false, isSmiling: false, vibe: 'Guess: Tired / needs a break' },
    smirk:     { label: 'Smirk',     emoji: '😏', bg: '#a21caf', core: false, isSmiling: true,  vibe: 'Guess: Amused or sly' },
    excited:   { label: 'Excited',   emoji: '🤩', bg: '#c026d3', core: false, isSmiling: true,  vibe: 'Guess: Super excited & energized' },
    worried:   { label: 'Worried',   emoji: '😰', bg: '#4f46e5', core: false, isSmiling: false, vibe: 'Guess: Worried or stressed' },
    skeptical: { label: 'Skeptical', emoji: '🤨', bg: '#4338ca', core: false, isSmiling: false, vibe: 'Guess: Curious or skeptical' }
};

const TENSION_MOODS = new Set(['worried', 'fearful', 'angry', 'skeptical', 'smirk', 'disgusted']);

const CORE_MOOD_KEYS = ['neutral', 'happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised'];
const FACE_NET_SIZE = 112;   // input size of the landmark / mood / age nets

// Face ID (v20)
const ID_NET_SIZE = 150;           // input size of the face-recognition net
const ID_DIST_ALPHA = 0.45;        // how fast a face's "likeness" numbers follow the newest check (smoothing)
const ID_STICKY_BONUS = 0.03;      // a face keeps the name it already shows unless another name fits clearly better
// v21 growing angle profile: every saved person has one "slot" per head angle
const PROFILE_ANGLES = ['Front', 'Left', 'Right', 'Up', 'Down'];
const PROFILE_ANGLE_CAP = { Front: 4, Left: 3, Right: 3, Up: 3, Down: 3 };   // most pictures kept per angle
const PROFILE_MAX_SAMPLES = 16;
const NEW_FACE_SAMPLES = 6;        // clear samples needed before a new person is saved
// v28 experimental "Everyone (names only)" mode
const CROWD_MAX_FACES = 40;            // boxes at most (the face finder rarely gives more)
// Measured on a 1280-wide camera picture: faces about 105 px wide - the normal finder setting (320) sees 0 of 20,
// 416 sees 10, 512 sees 15, 608 sees all 20; faces about 70 px - only 608 sees some. One finder run at 608 takes
// about 220 ms on a ThinkPad T490, so this mode shows about 4 pictures per second.
const CROWD_DET_W = 960;
const CROWD_FINDER_INPUT = 608;
const CROWD_RECHECK_KNOWN_MS = 8000;   // a face with a confirmed name is looked at again this often
const CROWD_RECHECK_UNKNOWN_MS = 4000; // an unknown face gets another try this often (the first look may have been a bad angle)
const NEW_FACE_ASK_BELOW = 0.62;   // a new face closer than this to a saved person is a "look-alike": ask before saving

// v18 "find once, then follow" engine:
//   redetectMs = how often the (slow) face finder runs while faces are being followed
//   cocoMs     = how often body detection runs while faces are also tracked
//   exprEvery  = mood net runs on every Nth frame (landmarks still run every frame)
//   uiMs       = how often the side panels are refreshed
const SPEED_PROFILES = {
    eco:      { detW: 256, tinyInput: 192, minIntervalMs: 80, faceIdCacheMs: 2200, redetectMs: 900, cocoMs: 2000, exprEvery: 3, uiMs: 250 },
    balanced: { detW: 320, tinyInput: 320, minIntervalMs: 30, faceIdCacheMs: 1500, redetectMs: 600, cocoMs: 1200, exprEvery: 2, uiMs: 150 },
    max:      { detW: 480, tinyInput: 320, minIntervalMs: 0,  faceIdCacheMs: 850,  redetectMs: 300, cocoMs: 600,  exprEvery: 1, uiMs: 110 }
};
