/** 拡張子 (小文字) から種類 (MIME) への対応 */
const byExtension: { readonly [extension in string]?: string } = {
  // 画像
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  ico: 'image/vnd.microsoft.icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
  // 音声
  aac: 'audio/aac',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  // 動画
  m4v: 'video/mp4',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  ogv: 'video/ogg',
  webm: 'video/webm',
  // 文書
  csv: 'text/csv',
  htm: 'text/html',
  html: 'text/html',
  json: 'application/json',
  md: 'text/markdown',
  pdf: 'application/pdf',
  txt: 'text/plain',
  // 書類
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // まとめ
  gz: 'application/gzip',
  tar: 'application/x-tar',
  zip: 'application/zip',
}

/** 分からない種類 */
export const unknownMediaType = 'application/octet-stream'

/**
 * ファイル名の拡張子から種類 (MIME) を決める。拡張子が無いか、知らない拡張子なら `application/octet-stream`。
 * 先頭のドットだけの名前 (`.bashrc`) は拡張子を持たないとする
 */
export function mediaTypeOfName(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return unknownMediaType
  }
  return byExtension[name.slice(dot + 1).toLowerCase()] ?? unknownMediaType
}
