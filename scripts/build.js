// Builds the site into dist/: copies the static pages, then fills in the
// logbook and brokerage pages from the entries saved in content/.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const UPLOADS = path.join('assets', 'uploads');
const MAX_PHOTO_SIZE = 1600;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function readEntries(folder) {
  const dir = path.join(ROOT, 'content', folder);
  if (!fs.existsSync(dir)) return [];
  const entries = [];
  fs.readdirSync(dir).filter(function (f) { return f.endsWith('.json'); }).sort().forEach(function (file) {
    // One bad file shouldn't stop the rest of the site from updating.
    try {
      const entry = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      if (!hasValue(entry.title)) throw new Error('it has no title');
      if (entry.visible !== false) entries.push(entry);
    } catch (err) {
      console.warn('WARNING: skipped content/' + folder + '/' + file + ': ' + err.message);
    }
  });
  return entries;
}

function newestFirst(field) {
  return function (a, b) { return String(b[field] || '').localeCompare(String(a[field] || '')); };
}

function paragraphs(text) {
  if (!hasValue(text)) return '';
  return String(text).replace(/\r\n/g, '\n').trim().split(/\n\s*\n/).map(function (p) {
    return '<p>' + escapeHtml(p.trim()).replace(/\n/g, '<br>') + '</p>';
  }).join('\n');
}

function photoList(entry) {
  return [].concat(entry.photos || []).filter(function (src) {
    if (!hasValue(src)) return false;
    if (/^https?:\/\//.test(src)) return true;
    if (String(src).startsWith('/assets/') && fs.existsSync(path.join(ROOT, src))) return true;
    console.warn('WARNING: photo not found for "' + entry.title + '": ' + src);
    return false;
  });
}

function photoButton(src, i, title) {
  return '<button type="button" class="photo-button" data-photo="' + escapeHtml(src) + '" aria-label="View photo ' + (i + 1) + ' of ' + escapeHtml(title) + '">' +
    '<img src="' + escapeHtml(src) + '" alt="" loading="lazy"></button>';
}

function renderPhotos(entry) {
  const photos = photoList(entry);
  if (!photos.length) return '';
  const buttons = photos.map(function (src, i) { return photoButton(src, i, entry.title); });
  return '<div class="entry-photos" data-photo-set>\n<div class="art-frame">' + buttons[0] + '</div>\n' +
    (buttons.length > 1 ? '<div class="entry-thumbs">' + buttons.slice(1).join('') + '</div>\n' : '') + '</div>\n';
}

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return '';
  return new Date(Date.UTC(+match[1], match[2] - 1, +match[3])).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'
  });
}

function renderLogbook(entries) {
  return '<div class="timeline">\n' + entries.map(function (entry) {
    return '<div class="timeline-item">\n<span class="year">' + formatDate(entry.date) + '</span>\n' +
      '<h3>' + escapeHtml(entry.title) + '</h3>\n' + paragraphs(entry.body) + '\n' + renderPhotos(entry) + '</div>';
  }).join('\n') + '\n</div>';
}

function renderListing(entry) {
  const status = entry.status || 'Available';
  const price = hasValue(entry.price) && !isNaN(entry.price)
    ? '$' + Number(entry.price).toLocaleString('en-US') : 'Call for price';
  const specs = [
    ['Year', entry.year], ['Engine', entry.engine], ['Hours', entry.hours], ['Location', entry.location], ['Asking', price]
  ].filter(function (spec) { return hasValue(spec[1]); }).map(function (spec) {
    return '<span><strong>' + spec[0] + '</strong>' + escapeHtml(spec[1]) + '</span>';
  }).join('');
  return '<div class="listing-card">\n' + renderPhotos(entry) + '<div class="model-card-body">\n' +
    '<span class="status-pill status-' + escapeHtml(status.toLowerCase().replace(/[^a-z]+/g, '-')) + '">' + escapeHtml(status) + '</span>\n' +
    '<h3 class="model-title">' + escapeHtml(entry.title) + '</h3>\n' + paragraphs(entry.description) + '\n' +
    '<div class="specs">' + specs + '</div>\n' +
    (status === 'Sold' ? '' : '<a href="contact.html?boat=' + escapeHtml(encodeURIComponent(entry.title)) + '" class="btn btn-outline-dark btn-sm" style="margin-top:16px;">Ask about this boat</a>\n') +
    '</div>\n</div>';
}

function renderListings(entries) {
  return '<div class="grid-2 listing-grid">\n' + entries.map(renderListing).join('\n') + '\n</div>';
}

// Replaces what's between the BUILD markers. With no entries, the message already on the page stays.
function fillPage(file, name, html) {
  const target = path.join(DIST, file);
  const page = fs.readFileSync(target, 'utf8');
  const start = '<!-- BUILD:' + name + ' -->';
  const end = '<!-- /BUILD:' + name + ' -->';
  const from = page.indexOf(start);
  const to = page.indexOf(end);
  if (from === -1 || to === -1) throw new Error(file + ' is missing its ' + name + ' markers');
  fs.writeFileSync(target, page.slice(0, from) + html + page.slice(to + end.length));
}

// Phone photos are huge: shrink them for the web and apply their rotation.
async function shrinkPhotos() {
  const dir = path.join(DIST, UPLOADS);
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir, { recursive: true }).filter(function (f) { return /\.(jpe?g|png|webp)$/i.test(f); });
  for (const file of files) {
    const target = path.join(dir, file);
    try {
      const output = await sharp(fs.readFileSync(target)).rotate()
        .resize({ width: MAX_PHOTO_SIZE, height: MAX_PHOTO_SIZE, fit: 'inside', withoutEnlargement: true }).toBuffer();
      fs.writeFileSync(target, output);
    } catch (err) {
      console.warn('WARNING: could not resize ' + file + ', using the original: ' + err.message);
    }
  }
}

async function build() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST);
  fs.readdirSync(ROOT).forEach(function (name) {
    if (name.endsWith('.html') || ['assets', 'css', 'js'].includes(name)) {
      fs.cpSync(path.join(ROOT, name), path.join(DIST, name), {
        recursive: true,
        filter: function (src) { return !['.DS_Store', '.gitkeep'].includes(path.basename(src)); }
      });
    }
  });

  const posts = readEntries('logbook').sort(newestFirst('date'));
  if (posts.length) fillPage('logbook.html', 'logbook', renderLogbook(posts));

  const listings = readEntries('listings').sort(newestFirst('listed'));
  listings.sort(function (a, b) { return (a.status === 'Sold') - (b.status === 'Sold'); });
  if (listings.length) fillPage('for-sale.html', 'listings', renderListings(listings));

  await shrinkPhotos();
  console.log('Built dist/ with ' + posts.length + ' logbook post(s) and ' + listings.length + ' listing(s).');
}

build().catch(function (err) { console.error(err); process.exit(1); });
