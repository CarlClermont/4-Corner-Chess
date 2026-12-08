/*
 * Zero-dependency ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level M, Versions 1-6)
 * Supports UTF-8 strings up to 106 bytes and renders crisp inline SVG with 4-module quiet zone.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LocalQR = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Version table for ECC Level M (format EC bits = 0b00)
  // Every version 1..6 has equal-size blocks and no version info blocks.
  var VERSIONS = [
    null,
    { ver: 1, size: 21, totalData: 16,  blocks: 1, dataPerBlock: 16, ecPerBlock: 10, align: [] },
    { ver: 2, size: 25, totalData: 28,  blocks: 1, dataPerBlock: 28, ecPerBlock: 16, align: [6, 18] },
    { ver: 3, size: 29, totalData: 44,  blocks: 1, dataPerBlock: 44, ecPerBlock: 26, align: [6, 22] },
    { ver: 4, size: 33, totalData: 64,  blocks: 2, dataPerBlock: 32, ecPerBlock: 18, align: [6, 26] },
    { ver: 5, size: 37, totalData: 86,  blocks: 2, dataPerBlock: 43, ecPerBlock: 24, align: [6, 30] },
    { ver: 6, size: 41, totalData: 108, blocks: 4, dataPerBlock: 27, ecPerBlock: 16, align: [6, 34] }
  ];

  // GF(256) with primitive polynomial 0x11D
  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  (function initGF() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    var gen = rsGeneratorPoly(ecCount);
    var rem = new Array(ecCount);
    for (var i = 0; i < ecCount; i++) rem[i] = 0;

    for (var d = 0; d < data.length; d++) {
      var factor = data[d] ^ rem[0];
      rem.shift();
      rem.push(0);
      if (factor !== 0) {
        for (var j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function stringToUtf8Bytes(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(++i);
        var cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        bytes.push(
          0xe0 | (code >> 12),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    }
    return bytes;
  }

  function pickVersion(byteLen) {
    for (var v = 1; v < VERSIONS.length; v++) {
      // 4 bits mode + 8 bits length = 12 bits -> 2 bytes overhead before padding
      if (byteLen <= VERSIONS[v].totalData - 2) {
        return VERSIONS[v];
      }
    }
    throw new Error('QR payload too long (' + byteLen + ' bytes; max 106 bytes).');
  }

  function buildCodewords(bytes, spec) {
    var bits = [];
    function pushBits(val, count) {
      for (var i = count - 1; i >= 0; i--) {
        bits.push((val >> i) & 1);
      }
    }

    // Mode: Byte (0100)
    pushBits(0x4, 4);
    // Character count (8 bits for versions 1-9)
    pushBits(bytes.length, 8);
    for (var i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    var capacityBits = spec.totalData * 8;
    var terminator = Math.min(4, capacityBits - bits.length);
    pushBits(0, terminator);

    while (bits.length % 8 !== 0) {
      bits.push(0);
    }

    var data = [];
    for (var b = 0; b < bits.length; b += 8) {
      var val = 0;
      for (var k = 0; k < 8; k++) {
        val = (val << 1) | bits[b + k];
      }
      data.push(val);
    }

    var padBytes = [0xec, 0x11];
    var padIdx = 0;
    while (data.length < spec.totalData) {
      data.push(padBytes[padIdx]);
      padIdx ^= 1;
    }

    // Split into blocks and compute RS ECC
    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;
    for (var blk = 0; blk < spec.blocks; blk++) {
      var slice = data.slice(offset, offset + spec.dataPerBlock);
      offset += spec.dataPerBlock;
      dataBlocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, spec.ecPerBlock));
    }

    // Interleave data codewords, then EC codewords
    var codewords = [];
    for (var di = 0; di < spec.dataPerBlock; di++) {
      for (var db = 0; db < spec.blocks; db++) {
        codewords.push(dataBlocks[db][di]);
      }
    }
    for (var ei = 0; ei < spec.ecPerBlock; ei++) {
      for (var eb = 0; eb < spec.blocks; eb++) {
        codewords.push(ecBlocks[eb][ei]);
      }
    }

    return codewords;
  }

  function createEmptyGrid(size) {
    var grid = new Array(size);
    for (var r = 0; r < size; r++) {
      grid[r] = new Array(size);
      for (var c = 0; c < size; c++) {
        grid[r][c] = null; // null = unset, 0 = light, 1 = dark
      }
    }
    return grid;
  }

  function placeFinder(grid, isFunc, topR, topC) {
    var size = grid.length;
    for (var dr = -1; dr <= 7; dr++) {
      for (var dc = -1; dc <= 7; dc++) {
        var r = topR + dr;
        var c = topC + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        var inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        var dark = false;
        if (inOuter) {
          if (dr === 0 || dr === 6 || dc === 0 || dc === 6) dark = true;
          else if (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) dark = true;
        }
        grid[r][c] = dark ? 1 : 0;
        isFunc[r][c] = true;
      }
    }
  }

  function placeAlignment(grid, isFunc, centerR, centerC) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        var r = centerR + dr;
        var c = centerC + dc;
        var dist = Math.max(Math.abs(dr), Math.abs(dc));
        grid[r][c] = (dist === 2 || dist === 0) ? 1 : 0;
        isFunc[r][c] = true;
      }
    }
  }

  function computeFormatBits(ecBits, mask) {
    var data = (ecBits << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    }
    var bits = ((data << 10) | rem) ^ 0x5412;
    return bits;
  }

  function drawFormatBits(grid, isFunc, ecBits, mask) {
    var size = grid.length;
    var bits = computeFormatBits(ecBits, mask);

    // First copy around top-left finder
    for (var i = 0; i <= 5; i++) {
      grid[8][i] = (bits >> (14 - i)) & 1;
      isFunc[8][i] = true;
    }
    grid[8][7] = (bits >> 8) & 1;
    grid[8][8] = (bits >> 7) & 1;
    grid[7][8] = (bits >> 6) & 1;
    isFunc[8][7] = isFunc[8][8] = isFunc[7][8] = true;
    for (var j = 9; j < 15; j++) {
      grid[14 - j][8] = (bits >> (14 - j)) & 1;
      isFunc[14 - j][8] = true;
    }

    // Second copy: bottom-left (col 8) and top-right (row 8)
    for (var k = 0; k < 7; k++) {
      grid[size - 1 - k][8] = (bits >> (14 - k)) & 1;
      isFunc[size - 1 - k][8] = true;
    }
    for (var m = 7; m < 15; m++) {
      grid[8][size - 15 + m] = (bits >> (14 - m)) & 1;
      isFunc[8][size - 15 + m] = true;
    }

    // Fixed dark module
    grid[size - 8][8] = 1;
    isFunc[size - 8][8] = true;
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function evaluatePenalty(grid) {
    var size = grid.length;
    var penalty = 0;

    // Rule 1: 5+ consecutive same-color modules in row/col
    for (var r = 0; r < size; r++) {
      var runColor = grid[r][0];
      var runLen = 1;
      for (var c = 1; c < size; c++) {
        if (grid[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = grid[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    for (var c2 = 0; c2 < size; c2++) {
      var colColor = grid[0][c2];
      var colLen = 1;
      for (var r2 = 1; r2 < size; r2++) {
        if (grid[r2][c2] === colColor) {
          colLen++;
        } else {
          if (colLen >= 5) penalty += 3 + (colLen - 5);
          colColor = grid[r2][c2];
          colLen = 1;
        }
      }
      if (colLen >= 5) penalty += 3 + (colLen - 5);
    }

    // Rule 2: 2x2 blocks of same color
    for (var br = 0; br < size - 1; br++) {
      for (var bc = 0; bc < size - 1; bc++) {
        var v = grid[br][bc];
        if (v === grid[br][bc + 1] && v === grid[br + 1][bc] && v === grid[br + 1][bc + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: dark ratio balance
    var darkCount = 0;
    for (var dr = 0; dr < size; dr++) {
      for (var dc = 0; dc < size; dc++) {
        if (grid[dr][dc] === 1) darkCount++;
      }
    }
    var pct = (darkCount * 100) / (size * size);
    var dev = Math.floor(Math.abs(pct - 50) / 5);
    penalty += dev * 10;

    return penalty;
  }

  function encodeMatrix(text) {
    var bytes = stringToUtf8Bytes(String(text));
    var spec = pickVersion(bytes.length);
    var codewords = buildCodewords(bytes, spec);
    var size = spec.size;

    var baseGrid = createEmptyGrid(size);
    var isFunc = createEmptyGrid(size);

    // 1. Finder patterns + separators
    placeFinder(baseGrid, isFunc, 0, 0);
    placeFinder(baseGrid, isFunc, 0, size - 7);
    placeFinder(baseGrid, isFunc, size - 7, 0);

    // 2. Timing patterns
    for (var t = 8; t < size - 8; t++) {
      var bit = (t % 2 === 0) ? 1 : 0;
      baseGrid[6][t] = bit;
      isFunc[6][t] = true;
      baseGrid[t][6] = bit;
      isFunc[t][6] = true;
    }

    // 3. Alignment pattern (V2-V6 have a single center at [align[1], align[1]])
    if (spec.align.length === 2) {
      placeAlignment(baseGrid, isFunc, spec.align[1], spec.align[1]);
    }

    // 4. Reserve format info + dark module
    drawFormatBits(baseGrid, isFunc, 0, 0);

    // 5. Place data bits in zigzag columns right-to-left
    var bitIdx = 0;
    var totalBits = codewords.length * 8;
    var upward = true;
    for (var col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5; // skip vertical timing column
      for (var step = 0; step < size; step++) {
        var row = upward ? (size - 1 - step) : step;
        for (var dx = 0; dx < 2; dx++) {
          var cc = col - dx;
          if (!isFunc[row][cc]) {
            var bitVal = 0;
            if (bitIdx < totalBits) {
              bitVal = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            baseGrid[row][cc] = bitVal;
          }
        }
      }
      upward = !upward;
    }

    // 6. Pick best mask (0..7)
    var bestMask = 0;
    var bestScore = Infinity;
    var bestGrid = null;

    for (var mask = 0; mask < 8; mask++) {
      var cand = createEmptyGrid(size);
      for (var r = 0; r < size; r++) {
        for (var c = 0; c < size; c++) {
          var val = baseGrid[r][c];
          if (!isFunc[r][c] && maskCondition(mask, r, c)) {
            val ^= 1;
          }
          cand[r][c] = val;
        }
      }
      drawFormatBits(cand, isFunc, 0, mask); // EC level M = 0b00
      var score = evaluatePenalty(cand);
      if (score < bestScore) {
        bestScore = score;
        bestMask = mask;
        bestGrid = cand;
      }
    }

    return {
      version: spec.ver,
      size: size,
      mask: bestMask,
      matrix: bestGrid
    };
  }

  function toSVG(text, opts) {
    var options = opts || {};
    var margin = typeof options.margin === 'number' ? options.margin : 4;
    var dark = options.dark || '#0f1117';
    var light = options.light || '#ffffff';
    var res = encodeMatrix(text);
    var size = res.size;
    var total = size + margin * 2;

    var parts = [];
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" shape-rendering="crispEdges" role="img" aria-label="QR code to join room">');
    parts.push('<rect width="' + total + '" height="' + total + '" fill="' + light + '"/>');

    var pathData = '';
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (res.matrix[r][c] === 1) {
          pathData += 'M' + (c + margin) + ',' + (r + margin) + 'h1v1h-1z';
        }
      }
    }
    parts.push('<path d="' + pathData + '" fill="' + dark + '"/>');
    parts.push('</svg>');
    return parts.join('');
  }

  return {
    encodeMatrix: encodeMatrix,
    toSVG: toSVG,
    _internal: {
      rsComputeRemainder: rsComputeRemainder,
      computeFormatBits: computeFormatBits,
      buildCodewords: buildCodewords,
      pickVersion: pickVersion
    }
  };
});
