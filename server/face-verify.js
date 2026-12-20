const fs = require('fs');
const path = require('path');
const Jimp = require('jimp-compact');

// Gunakan backend WASM agar berjalan 100% offline di Node.js v24 tanpa kompilasi native C++
const tf = require('@tensorflow/tfjs');
const wasmBackend = require('@tensorflow/tfjs-backend-wasm');
const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');

const MODEL_DIR = path.join(__dirname, '..', 'node_modules', '@vladmandic', 'face-api', 'model');
const WASM_DIR = path.join(__dirname, '..', 'node_modules', '@tensorflow', 'tfjs-backend-wasm', 'dist') + path.sep;

// Ambang jarak Euclidean ResNet-34 128D (semakin kecil = semakin mirip):
// - Orang sama normal: 0.15 - 0.42
// - Orang sama pakai kacamata / topi / hijab / beda cahaya / sudut miring: 0.42 - 0.57
// - Orang berbeda (teman / titip absen): 0.68 - 0.95+
// Threshold 0.58 (di bawah standar dlib 0.60) memberi keseimbangan optimal:
// cepat & toleran terhadap kacamata/atribut parsial, namun tetap tegas menolak orang lain.
const FACE_MATCH_THRESHOLD = 0.58;
const DUPLICATE_FACE_THRESHOLD = 0.48;
// Batas keamanan saat pengguna yang sudah login menambahkan tampilan alternatif (mis. kacamata gelap/tebal)
// Selalu dibandingkan terhadap jangkar wajah asli saat pendaftaran awal agar mustahil terjadi drift ke wajah teman!
const ALTERNATE_APPEARANCE_THRESHOLD = 0.64;

let initPromise = null;

async function ensureModelsLoaded() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      if (typeof wasmBackend.setWasmPaths === 'function') {
        wasmBackend.setWasmPaths(WASM_DIR);
      }
      await tf.setBackend('wasm');
      await tf.ready();
    } catch {
      await tf.setBackend('cpu');
      await tf.ready();
    }

    if (!fs.existsSync(MODEL_DIR)) {
      throw new Error('Folder model face-api tidak ditemukan di node_modules');
    }

    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromDisk(MODEL_DIR),
      faceapi.nets.ssdMobilenetv1.loadFromDisk(MODEL_DIR),
      faceapi.nets.faceLandmark68Net.loadFromDisk(MODEL_DIR),
      faceapi.nets.faceRecognitionNet.loadFromDisk(MODEL_DIR),
    ]);
    return true;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

/**
 * Pra-pemanasan model AI saat server menyala agar verifikasi wajah pengguna pertama langsung cepat.
 */
async function warmUpModels() {
  try {
    await ensureModelsLoaded();
    const dummy = tf.zeros([128, 128, 3], 'int32');
    try {
      await faceapi.detectSingleFace(
        dummy,
        new faceapi.TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.5 })
      );
    } finally {
      dummy.dispose();
    }
    return true;
  } catch {
    return false;
  }
}

function jimpToRgbTensor(img) {
  const { width, height, data } = img.bitmap;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    rgb[j] = data[i];
    rgb[j + 1] = data[i + 1];
    rgb[j + 2] = data[i + 2];
  }
  return {
    tensor: tf.tensor3d(rgb, [height, width, 3], 'int32'),
    width,
    height,
  };
}

async function decodeImage(imageBuffer, maxDim = 480) {
  const img = await Jimp.read(imageBuffer);
  const origW = img.bitmap.width;
  const origH = img.bitmap.height;
  if (origW < 80 || origH < 80) {
    throw new Error('IMAGE_TOO_SMALL');
  }
  if (origW > maxDim || origH > maxDim) {
    if (origW >= origH) {
      img.resize(maxDim, Jimp.AUTO);
    } else {
      img.resize(Jimp.AUTO, maxDim);
    }
  }
  return img;
}

/**
 * Deteksi kotak wajah SAJA (tanpa ResNet-34!) agar sangat cepat (~30-140ms).
 * ResNet-34 hanya dijalankan 1 kali pada wajah pemenang terakhir.
 */
async function detectBoxesOnly(tensor, mode, threshold) {
  const options =
    mode === 'tiny'
      ? new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: threshold })
      : new faceapi.SsdMobilenetv1Options({ minConfidence: threshold });
  const dets = await faceapi.detectAllFaces(tensor, options);
  return dets || [];
}

/**
 * Ekstrak vektor wajah 128-dimensi (ResNet-34) dari foto kamera depan.
 * - Jalur utama: deteksi kotak super cepat TinyFaceDetector -> ResNet-34 tepat 1 kali.
 * - Fallback otomatis ke SSD MobileNet + auto-pencahayaan + close-up padding agar tetap mudah
 *   terdeteksi meski memakai kacamata, topi, hijab, atau pencahayaan redup/silau,
 *   namun tetap menolak wajah yang tertutup penuh atau lebih dari 1 orang.
 */
async function extractSingleFaceDescriptor(imageBuffer) {
  await ensureModelsLoaded();
  let img = null;
  try {
    img = await decodeImage(imageBuffer, 480);
  } catch (e) {
    if (e && e.message === 'IMAGE_TOO_SMALL') {
      return {
        ok: false,
        code: 'IMAGE_TOO_SMALL',
        error: 'Resolusi foto kamera terlalu kecil. Gunakan kamera depan yang jelas.',
      };
    }
    return {
      ok: false,
      code: 'INVALID_IMAGE',
      error: 'Format gambar tidak dapat dibaca. Silakan coba pindai wajah lagi.',
    };
  }

  let activeTensorObj = jimpToRgbTensor(img);
  let refWidth = activeTensorObj.width;
  let detections = [];

  try {
    // Tahap 1: Deteksi kotak super cepat (TinyFaceDetector, ~35ms)
    const fastDets = await detectBoxesOnly(activeTensorObj.tensor, 'tiny', 0.38);
    const fastSig = fastDets.filter((d) => d.box.width >= refWidth * 0.09);

    if (fastSig.length === 1 && Number(fastSig[0].score || 0) >= 0.45) {
      detections = fastSig;
    } else {
      // Tahap 2: SSD MobileNet v1 (lebih tangguh untuk kacamata, topi, hijab, sudut miring)
      detections = await detectBoxesOnly(activeTensorObj.tensor, 'ssd', 0.34);

      // Tahap 3: Penyesuaian cahaya/kontras otomatis (membantu ruangan redup / backlight / lensa kacamata)
      if (detections.length === 0 || (detections.length === 1 && Number(detections[0].score || 0) < 0.42)) {
        const enhanced = img.clone().normalize().brightness(0.08).contrast(0.10);
        const enhTensorObj = jimpToRgbTensor(enhanced);
        const retryLight = await detectBoxesOnly(enhTensorObj.tensor, 'ssd', 0.32);
        const bestOld = detections[0] ? Number(detections[0].score || 0) : 0;
        const bestNew = retryLight[0] ? Number(retryLight[0].score || 0) : 0;
        if (retryLight.length > 0 && (detections.length === 0 || bestNew > bestOld + 0.04)) {
          activeTensorObj.tensor.dispose();
          activeTensorObj = enhTensorObj;
          refWidth = activeTensorObj.width;
          detections = retryLight;
        } else {
          enhTensorObj.tensor.dispose();
        }
      }

      // Tahap 4: Fallback khusus jarak sangat dekat (close-up mengisi >60% layar)
      if (detections.length === 0) {
        const padX = Math.round(img.bitmap.width * 0.35);
        const padY = Math.round(img.bitmap.height * 0.35);
        const canvasW = img.bitmap.width + padX * 2;
        const canvasH = img.bitmap.height + padY * 2;
        const padded = new Jimp(canvasW, canvasH, 0x262626ff);
        padded.composite(img, padX, padY);
        let scale = 1;
        if (canvasW > 480 || canvasH > 480) {
          scale = 480 / Math.max(canvasW, canvasH);
          padded.resize(Math.round(canvasW * scale), Math.round(canvasH * scale));
        }
        const padTensorObj = jimpToRgbTensor(padded);
        const retryPad = await detectBoxesOnly(padTensorObj.tensor, 'ssd', 0.34);
        if (retryPad.length > 0) {
          activeTensorObj.tensor.dispose();
          activeTensorObj = padTensorObj;
          refWidth = Math.round(img.bitmap.width * scale);
          detections = retryPad;
        } else {
          padTensorObj.tensor.dispose();
        }
      }
    }

    if (!detections || detections.length === 0) {
      return {
        ok: false,
        code: 'NO_FACE',
        error: 'Wajah belum terdeteksi. Arahkan wajah ke dalam lingkaran dan jangan tutupi seluruh wajah.',
      };
    }

    // Saring deteksi wajah utama (abaikan bayangan/orang jauh di belakang < 8% lebar layar)
    const significant = detections.filter((d) => d.box.width >= refWidth * 0.08);
    const list = significant.length > 0 ? significant : detections;

    if (list.length > 1) {
      // Jika ada 1 wajah sangat dominan di depan (>2.0x lebih besar dari wajah jauh di latar belakang),
      // fokus ke wajah utama di depan agar orang yang melintas di belakang tidak mengganggu lockscreen
      const sorted = [...list].sort((a, b) => b.box.width - a.box.width);
      const primaryW = sorted[0].box.width;
      const secondW = sorted[1].box.width;
      if (primaryW < secondW * 2.0) {
        return {
          ok: false,
          code: 'MULTIPLE_FACES',
          error: 'Terdeteksi lebih dari 1 wajah. Pastikan hanya wajah Anda di depan kamera.',
        };
      }
      list.length = 0;
      list.push(sorted[0]);
    }

    const bestDet = list[0];
    const box = bestDet.box;
    const score = Number(bestDet.score || 0);

    // Ambang 0.38 meloloskan pengguna berkacamata/topi/hijab, namun menolak wajah tertutup penuh
    if (score < 0.38) {
      return {
        ok: false,
        code: 'LOW_QUALITY',
        error: 'Wajah kurang terlihat jelas. Cari tempat lebih terang dan pastikan wajah tidak tertutup penuh.',
      };
    }

    if (box.width < refWidth * 0.12) {
      return {
        ok: false,
        code: 'FACE_TOO_SMALL',
        error: 'Wajah terlalu jauh. Dekatkan wajah Anda sedikit ke kamera.',
      };
    }

    // Jalankan 68-Landmark + ResNet-34 128D TEPAT 1 KALI hanya untuk wajah pemenang!
    const described = await new faceapi.DetectSingleFaceLandmarksTask(
      Promise.resolve({ detection: bestDet }),
      activeTensorObj.tensor,
      false
    ).withFaceDescriptor();

    if (!described || !described.descriptor) {
      return {
        ok: false,
        code: 'NO_FACE',
        error: 'Gagal membaca fitur wajah. Arahkan wajah lurus ke kamera lalu coba lagi.',
      };
    }

    return {
      ok: true,
      descriptor: Array.from(described.descriptor, (v) => Number(v.toFixed(6))),
      score: Number(score.toFixed(4)),
      box: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      },
      imageSize: { width: activeTensorObj.width, height: activeTensorObj.height },
    };
  } finally {
    if (activeTensorObj && activeTensorObj.tensor) {
      activeTensorObj.tensor.dispose();
    }
  }
}

function euclideanDistance(descA, descB) {
  if (!Array.isArray(descA) || !Array.isArray(descB) || descA.length !== 128 || descB.length !== 128) {
    return 999;
  }
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const diff = Number(descA[i]) - Number(descB[i]);
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Konversi jarak Euclidean (0.0 .. 1.0) ke persentase kemiripan intuitif (0% .. 100%)
 */
function distanceToSimilarity(dist) {
  if (!Number.isFinite(dist) || dist >= 1.0) return 0;
  const pct = Math.round(Math.max(0, Math.min(100, (1 - dist / 0.88) * 100)));
  return pct;
}

function compareDescriptorToProfile(candidateDescriptor, storedDescriptors, threshold = FACE_MATCH_THRESHOLD) {
  const list = Array.isArray(storedDescriptors)
    ? Array.isArray(storedDescriptors[0])
      ? storedDescriptors
      : storedDescriptors.length === 128
        ? [storedDescriptors]
        : []
    : [];
  if (list.length === 0) {
    return { matched: false, distance: 999, similarity: 0 };
  }
  const anchorDist = euclideanDistance(candidateDescriptor, list[0]);
  let bestDist = anchorDist;
  for (let idx = 1; idx < list.length; idx++) {
    const d = euclideanDistance(candidateDescriptor, list[idx]);
    if (d < bestDist) bestDist = d;
  }
  // Hitung juga jarak ke vektor rata-rata (centroid) bila tersimpan >= 2 sampel
  // (memperkuat kecocokan saat memakai kacamata / beda pencahayaan tanpa melonggarkan penipu)
  if (list.length >= 2) {
    const centroid = new Array(128).fill(0);
    for (const ref of list) {
      for (let i = 0; i < 128; i++) centroid[i] += Number(ref[i]);
    }
    for (let i = 0; i < 128; i++) centroid[i] /= list.length;
    const centroidDist = euclideanDistance(candidateDescriptor, centroid);
    if (centroidDist < bestDist) bestDist = centroidDist;
  }
  // Anchor Guard anti-drift: meski memakai tampilan alternatif (kacamata tebal/topi),
  // wajah tetap wajib tidak melenceng ekstrem dari jangkar asli pemilik (> 0.70 = orang lain!)
  const anchorSafe = anchorDist <= Math.max(0.70, threshold + 0.08);
  const effectiveDist = anchorSafe ? bestDist : anchorDist;
  return {
    matched: anchorSafe && bestDist <= threshold,
    distance: Number(effectiveDist.toFixed(4)),
    similarity: distanceToSimilarity(effectiveDist),
    threshold,
  };
}

/**
 * Hitung perbedaan piksel rata-rata antar 2 frame berurutan (anti replay frame identik / beku)
 */
async function checkFramesNotIdentical(buf1, buf2) {
  try {
    const [i1, i2] = await Promise.all([Jimp.read(buf1), Jimp.read(buf2)]);
    i1.resize(64, 64);
    i2.resize(64, 64);
    const d1 = i1.bitmap.data;
    const d2 = i2.bitmap.data;
    let totalDiff = 0;
    const pixels = d1.length / 4;
    for (let i = 0; i < d1.length; i += 4) {
      totalDiff += Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]);
    }
    const meanDiff = totalDiff / (pixels * 3);
    return { ok: meanDiff >= 0.7, meanDiff: Number(meanDiff.toFixed(2)) };
  } catch {
    return { ok: true, meanDiff: 0 };
  }
}

module.exports = {
  FACE_MATCH_THRESHOLD,
  DUPLICATE_FACE_THRESHOLD,
  ALTERNATE_APPEARANCE_THRESHOLD,
  ensureModelsLoaded,
  warmUpModels,
  extractSingleFaceDescriptor,
  euclideanDistance,
  distanceToSimilarity,
  compareDescriptorToProfile,
  checkFramesNotIdentical,
};
