'use strict';

var fs = require('fs');
var path = require('path');

var ROOT = path.resolve(__dirname, '..');
var PUBLIC_DIR = path.join(ROOT, 'public');
var SHARED_ENGINE = path.join(ROOT, 'shared', 'engine.js');
var TARGET_WEB_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'web');
var TARGET_SHARED_DIR = path.join(TARGET_WEB_DIR, 'shared');

function copyDirFiles(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  var entries = fs.readdirSync(srcDir, { withFileTypes: true });
  var count = 0;
  for (var i = 0; i < entries.length; i++) {
    var ent = entries[i];
    if (ent.isFile()) {
      fs.copyFileSync(path.join(srcDir, ent.name), path.join(dstDir, ent.name));
      count++;
    }
  }
  return count;
}

var pubCount = copyDirFiles(PUBLIC_DIR, TARGET_WEB_DIR);
fs.mkdirSync(TARGET_SHARED_DIR, { recursive: true });
fs.copyFileSync(SHARED_ENGINE, path.join(TARGET_SHARED_DIR, 'engine.js'));

console.log('Synced ' + (pubCount + 1) + ' web asset files into android/app/src/main/assets/web/');
