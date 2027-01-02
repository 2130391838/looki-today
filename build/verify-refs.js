const fs = require('node:fs');
const crypto = require('node:crypto');

const pass = process.env.SHARE_PASS;
if (!pass) throw new Error('缺少 SHARE_PASS，无法验证页面及媒体');
const keys = new Map();
function decrypt(salt, iv, ct) {
  const id = salt.toString('hex');
  if (!keys.has(id)) keys.set(id, crypto.pbkdf2Sync(pass, salt, 600000, 32, 'sha256'));
  const cipher = crypto.createDecipheriv('aes-256-gcm', keys.get(id), iv);
  cipher.setAuthTag(ct.subarray(-16));
  return Buffer.concat([cipher.update(ct.subarray(0, -16)), cipher.final()]);
}

const checked = new Map();
let bad = 0;
function report(message) {
  bad++;
  console.error(`  ✗ ${message}`);
}
function verify(ref, from) {
  if (!ref || !/^(i|m)\//.test(ref)) return;
  if (!checked.has(ref)) {
    let error = '';
    try {
      const bytes = fs.readFileSync(ref);
      if (bytes.length <= 44) throw new Error('媒体不完整');
      decrypt(bytes.subarray(0, 16), bytes.subarray(16, 28), bytes.subarray(28));
    } catch (e) {
      error = e.code === 'ENOENT' ? '文件不存在' : '当前口令无法解密';
    }
    checked.set(ref, error);
  }
  if (checked.get(ref)) report(`${from} → ${ref}：${checked.get(ref)}`);
}

const files = ['index.html', ...fs.readdirSync('d').filter(f => /^\d{4}-\d{2}-\d{2}\.html$/.test(f)).map(f => `d/${f}`)];
for (const file of files) {
  let page;
  try {
    const html = fs.readFileSync(file, 'utf8');
    const envelope = JSON.parse(html.match(/(?:var|const) E=(\{.*?\});/s)[1]);
    page = JSON.parse(decrypt(...['salt', 'iv', 'ct'].map(k => Buffer.from(envelope[k], 'base64'))));
  } catch {
    report(`${file}：页面无法解密`);
    continue;
  }
  const urls = new Set([page.journal?.img, page.journal?.full, page.comic?.src, page.comic?.full,
    page.vlog?.poster, page.vlog?.src, page.cover?.hero, ...(page.cover?.slides || []).map(s => s.rel)]);
  const byImg = new Map();
  for (const item of page.items || []) {
    urls.add(item.img);
    urls.add(item.full);
    if (!item.img) continue;
    if (byImg.has(item.img) && byImg.get(item.img) !== item.id) report(`${file}：两条片段共用缩略图 ${item.img}`);
    byImg.set(item.img, item.id);
  }
  if (page.journal?.img && page.journal.img === page.comic?.src) report(`${file}：插画和漫画共用图片`);
  for (const ref of urls) verify(ref, file);
}
if (fs.existsSync('m/live.json')) {
  try {
    const live = JSON.parse(fs.readFileSync('m/live.json', 'utf8'));
    for (const ref of [live.rel, live.full]) verify(ref, 'm/live.json');
  } catch { report('m/live.json：无法读取'); }
}
console.log(`自检：${files.length} 个页面，${checked.size} 个媒体文件，${bad} 处错误`);
if (bad) process.exitCode = 1;
