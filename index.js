#!/usr/bin/env node

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { glob } from "glob";
import pngquant from "pngquant-bin";

const execFileAsync = promisify(execFile);

// 설정
const CONFIG = {
  quality: "65-80", // 품질 범위 (낮을수록 작은 파일)
  speed: 3, // 1(느림/고품질) ~ 11(빠름/저품질)
  suffix: "", // 빈 문자열이면 원본 덮어쓰기, "-min" 같은 접미사 추가 가능
};

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function formatPercent(before, after) {
  const percent = ((before - after) / before) * 100;
  return percent.toFixed(1) + "%";
}

async function compressPng(inputPath) {
  const stats = await fs.stat(inputPath);
  const originalSize = stats.size;

  const parsed = path.parse(inputPath);
  const outputPath = CONFIG.suffix
    ? path.join(parsed.dir, `${parsed.name}${CONFIG.suffix}${parsed.ext}`)
    : inputPath;

  const tempPath = inputPath + ".tmp";

  try {
    // pngquant 실행
    await execFileAsync(pngquant, [
      "--quality",
      CONFIG.quality,
      "--speed",
      String(CONFIG.speed),
      "--force",
      "--output",
      tempPath,
      inputPath,
    ]);

    // 압축된 파일 크기 확인
    const newStats = await fs.stat(tempPath);
    const newSize = newStats.size;

    // 압축된 파일이 더 작을 때만 교체
    if (newSize < originalSize) {
      await fs.rename(tempPath, outputPath);
      return {
        success: true,
        path: inputPath,
        originalSize,
        newSize,
        saved: originalSize - newSize,
      };
    } else {
      await fs.unlink(tempPath);
      return {
        success: true,
        path: inputPath,
        originalSize,
        newSize: originalSize,
        saved: 0,
        skipped: true,
      };
    }
  } catch (error) {
    // 임시 파일 정리
    try {
      await fs.unlink(tempPath);
    } catch {}

    // 품질 요구사항을 만족하지 못하는 경우 (이미 최적화된 이미지)
    if (error.message?.includes("quality")) {
      return {
        success: true,
        path: inputPath,
        originalSize,
        newSize: originalSize,
        saved: 0,
        skipped: true,
      };
    }

    return {
      success: false,
      path: inputPath,
      error: error.message,
    };
  }
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.log(`
PNG 압축 도구 (pngquant 기반)

사용법:
  node index.js <파일 또는 폴더 경로>
  node index.js ./images
  node index.js ./image.png

옵션 (index.js의 CONFIG에서 수정):
  quality: "${CONFIG.quality}" - 품질 범위 (낮을수록 작은 파일)
  speed: ${CONFIG.speed} - 속도 (1: 느림/고품질, 11: 빠름/저품질)
  suffix: "${CONFIG.suffix || "(없음=덮어쓰기)"}" - 출력 파일 접미사
`);
    process.exit(0);
  }

  const targetPath = path.resolve(args[0]);

  let pngFiles = [];

  try {
    const stats = await fs.stat(targetPath);

    if (stats.isDirectory()) {
      // 폴더인 경우 하위의 모든 PNG 파일 찾기
      pngFiles = await glob("**/*.png", {
        cwd: targetPath,
        absolute: true,
        nodir: true,
      });
    } else if (stats.isFile() && targetPath.toLowerCase().endsWith(".png")) {
      pngFiles = [targetPath];
    } else {
      console.error("PNG 파일이 아닙니다:", targetPath);
      process.exit(1);
    }
  } catch (error) {
    console.error("경로를 찾을 수 없습니다:", targetPath);
    process.exit(1);
  }

  if (pngFiles.length === 0) {
    console.log("PNG 파일을 찾을 수 없습니다.");
    process.exit(0);
  }

  console.log(`\n${pngFiles.length}개의 PNG 파일을 압축합니다...\n`);

  let totalOriginal = 0;
  let totalNew = 0;
  let successCount = 0;
  let skipCount = 0;
  let errorCount = 0;

  for (const file of pngFiles) {
    const result = await compressPng(file);
    const relativePath = path.relative(process.cwd(), result.path);

    if (result.success) {
      totalOriginal += result.originalSize;
      totalNew += result.newSize;

      if (result.skipped) {
        skipCount++;
        console.log(`⏭️  ${relativePath} (이미 최적화됨)`);
      } else {
        successCount++;
        console.log(
          `✅ ${relativePath}: ${formatBytes(result.originalSize)} → ${formatBytes(result.newSize)} (-${formatPercent(result.originalSize, result.newSize)})`
        );
      }
    } else {
      errorCount++;
      console.log(`❌ ${relativePath}: ${result.error}`);
    }
  }

  // 요약
  console.log(`\n${"─".repeat(50)}`);
  console.log(`압축 완료!`);
  console.log(
    `  성공: ${successCount}개 | 스킵: ${skipCount}개 | 실패: ${errorCount}개`
  );

  if (totalOriginal > 0) {
    const totalSaved = totalOriginal - totalNew;
    console.log(
      `  총 용량: ${formatBytes(totalOriginal)} → ${formatBytes(totalNew)}`
    );
    console.log(
      `  절약: ${formatBytes(totalSaved)} (${formatPercent(totalOriginal, totalNew)})`
    );
  }
  console.log();
}

main().catch(console.error);
