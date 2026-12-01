/** Offline Canvas2D scenes. Gradients, city geometry and soft sprites are cached. */
function makeSurface(width, height, ratio, paint) {
  var canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * ratio));
  canvas.height = Math.max(1, Math.ceil(height * ratio));
  var context = canvas.getContext('2d');
  if (!context) return null;
  context.scale(ratio, ratio);
  if (paint) paint(context, width, height);
  return canvas;
}
function randomBetween(min, max) { return min + Math.random() * (max - min); }
function glowSprite(color, size, ratio) {
  return makeSurface(size, size, ratio, function (c) {
    var r = size / 2;
    var gradient = c.createRadialGradient(r, r, 0, r, r, r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(0.18, color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gradient; c.fillRect(0, 0, size, size);
  });
}
function fillSky(c, width, height, stops) {
  var gradient = c.createLinearGradient(0, 0, width * 0.25, height);
  stops.forEach(function (stop) { gradient.addColorStop(stop[0], stop[1]); });
  c.fillStyle = gradient; c.fillRect(0, 0, width, height);
}
function paintMoon(c, width, height) {
  var x = width * 0.76, y = height * 0.2, r = Math.min(width * 0.09, height * 0.055, 50);
  var halo = c.createRadialGradient(x, y, r * 0.5, x, y, r * 4);
  halo.addColorStop(0, 'rgba(215,225,255,0.32)'); halo.addColorStop(1, 'rgba(144,168,255,0)');
  c.fillStyle = halo; c.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
  var moon = c.createRadialGradient(x - r * 0.3, y - r * 0.4, 0, x, y, r);
  moon.addColorStop(0, '#ffffef'); moon.addColorStop(0.8, '#e0e4f8'); moon.addColorStop(1, '#b9c4ed');
  c.fillStyle = moon; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(139,154,198,0.15)';
  [[0.3, 0.2, 0.18], [-0.25, 0.3, 0.24], [0.1, -0.35, 0.15]].forEach(function (spot) {
    c.beginPath(); c.arc(x + r * spot[0], y + r * spot[1], r * spot[2], 0, Math.PI * 2); c.fill();
  });
}
function paintSakuraBranches(c, width, height) {
  c.save(); c.translate(0, height * 0.83);
  c.strokeStyle = '#13172c'; c.lineCap = 'round';
  var branches = [
    [0, height * 0.15, width * 0.07, -height * 0.14, width * 0.28, -height * 0.22, 14],
    [width * 0.09, -height * 0.03, width * 0.12, -height * 0.25, width * 0.21, -height * 0.29, 7],
    [width * 0.15, -height * 0.14, width * 0.29, -height * 0.12, width * 0.4, -height * 0.19, 5]
  ];
  branches.forEach(function (b) {
    c.lineWidth = b[6]; c.beginPath(); c.moveTo(b[0], b[1]); c.quadraticCurveTo(b[2], b[3], b[4], b[5]); c.stroke();
  });
  for (var i = 0; i < 42; i++) {
    var x = randomBetween(width * 0.12, width * 0.4), y = -height * randomBetween(0.15, 0.31);
    c.fillStyle = i % 3 ? 'rgba(226,141,189,0.23)' : 'rgba(248,180,208,0.38)';
    c.beginPath(); c.arc(x, y, randomBetween(2, 5), 0, Math.PI * 2); c.fill();
  }
  c.restore();
}
function paintCity(c, width, height) {
  var colors = ['#e354ae', '#59dae6', '#7f6be6'];
  for (var layer = 0; layer < 3; layer++) {
    var x = -15;
    while (x < width) {
      var w = randomBetween(22, 66), h = randomBetween(height * 0.09, height * (0.31 + layer * 0.08));
      var y = height - h;
      c.fillStyle = ['#19172f', '#11132a', '#0b1023'][layer]; c.fillRect(x, y, w, h);
      if (layer > 0) {
        c.fillStyle = colors[Math.floor(Math.random() * colors.length)];
        c.globalAlpha = 0.55; c.fillRect(x + w - 3, y + 7, 1.5, h * 0.6);
        for (var wy = y + 12; wy < height; wy += 13) {
          for (var wx = x + 7; wx < x + w - 5; wx += 9) {
            if (Math.random() > 0.6) { c.globalAlpha = randomBetween(0.1, 0.45); c.fillRect(wx, wy, 3, 5); }
          }
        }
        if (Math.random() > 0.6) {
          c.globalAlpha = 0.6; c.fillRect(x + 5, y + 18, Math.min(w - 10, 16), 35);
          c.fillStyle = '#151229'; c.globalAlpha = 0.9;
          c.fillRect(x + 8, y + 23, 8, 2); c.fillRect(x + 10, y + 28, 2, 17);
        }
      }
      c.globalAlpha = 1; x += w + randomBetween(2, 10);
    }
  }
  var haze = c.createLinearGradient(0, height * 0.7, 0, height);
  haze.addColorStop(0, 'rgba(53,20,90,0)'); haze.addColorStop(1, 'rgba(93,39,125,0.35)');
  c.fillStyle = haze; c.fillRect(0, height * 0.7, width, height * 0.3);
}
function paintHills(c, width, height) {
  for (var layer = 0; layer < 3; layer++) {
    c.fillStyle = ['#3d3b73', '#252c56', '#141e3b'][layer];
    c.beginPath(); c.moveTo(0, height);
    c.lineTo(0, height * (0.86 + layer * 0.04));
    c.bezierCurveTo(width * 0.2, height * (0.8 + layer * 0.05), width * 0.5, height * (0.97 - layer * 0.025), width, height * (0.83 + layer * 0.05));
    c.lineTo(width, height); c.closePath(); c.fill();
  }
}
function makeCloud(ratio) {
  return makeSurface(520, 165, ratio, function (c) {
    var body = c.createLinearGradient(0, 30, 0, 155);
    body.addColorStop(0, 'rgba(255,219,231,0.52)');
    body.addColorStop(0.45, 'rgba(211,184,226,0.32)');
    body.addColorStop(1, 'rgba(111,127,186,0.01)');
    c.fillStyle = body;
    c.beginPath(); c.moveTo(12, 116);
    c.bezierCurveTo(37, 96, 67, 104, 82, 83);
    c.bezierCurveTo(89, 51, 125, 49, 142, 67);
    c.bezierCurveTo(164, 26, 210, 32, 229, 66);
    c.bezierCurveTo(254, 48, 282, 63, 293, 87);
    c.bezierCurveTo(325, 49, 368, 65, 380, 92);
    c.bezierCurveTo(418, 77, 444, 94, 465, 109);
    c.bezierCurveTo(479, 108, 494, 112, 510, 121);
    c.bezierCurveTo(386, 149, 123, 155, 12, 116); c.fill();
    for (var i = 0; i < 12; i++) {
      var x = 45 + i * 39, y = 85 + Math.sin(i * 1.7) * 17, r = randomBetween(35, 65);
      var g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(249,203,221,0.18)');
      g.addColorStop(0.58, 'rgba(214,177,218,0.12)');
      g.addColorStop(1, 'rgba(159,137,209,0)');
      c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
}
function createScene(id, width, height, dpr, quality) {
  var smallRatio = Math.min(dpr, 2);
  var density = clamp(width * height / 420000, 0.55, 1.7) * quality;
  var background = makeSurface(width, height, dpr, function (c) {
    if (id === 'cyber_tokyo') {
      fillSky(c, width, height, [[0, '#090d23'], [0.45, '#231336'], [1, '#09223b']]);
      var neon = glowSprite('rgba(173,52,172,0.5)', 256, 1);
      c.drawImage(neon, width * 0.15 - 120, height * 0.48, width * 0.85, height * 0.5);
      paintCity(c, width, height);
    } else if (id === 'shinkai_sky') {
      fillSky(c, width, height, [[0, '#07112f'], [0.35, '#303b7e'], [0.66, '#a666a1'], [0.87, '#f0a28e'], [1, '#f7ca9d']]);
      paintHills(c, width, height);
    } else {
      fillSky(c, width, height, [[0, '#080e27'], [0.45, '#182044'], [0.8, '#332544'], [1, '#111d31']]);
      paintMoon(c, width, height);
      paintHills(c, width, height);
      paintSakuraBranches(c, width, height);
    }
  });
  var stars = [], petals = [], fireflies = [], rain = [], bokeh = [], clouds = [];
  var i;
  if (id !== 'cyber_tokyo') {
    for (i = 0; i < Math.round(95 * density); i++) stars.push({
      x: Math.random() * width, y: Math.random() * height * 0.7,
      radius: randomBetween(0.35, 1.15), phase: Math.random() * 7, speed: randomBetween(0.4, 1.2)
    });
  }
  var petalSprite = makeSurface(22, 26, smallRatio, function (c) {
    var g = c.createLinearGradient(0, 0, 20, 26);
    g.addColorStop(0, '#fff1f5'); g.addColorStop(0.55, '#f4acc8'); g.addColorStop(1, '#cf6eab');
    c.fillStyle = g; c.beginPath(); c.moveTo(11, 25);
    c.bezierCurveTo(-8, 12, 4, -7, 11, 5); c.bezierCurveTo(21, -6, 30, 12, 11, 25); c.fill();
    c.strokeStyle = 'rgba(255,230,239,0.45)'; c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(11, 23); c.quadraticCurveTo(14, 13, 11, 6); c.stroke();
  });
  var fireflySprite = glowSprite('rgba(210,255,169,0.9)', 32, smallRatio);
  var bokehSprites = ['rgba(244,72,185,0.52)', 'rgba(76,221,236,0.48)', 'rgba(154,111,247,0.52)'].map(function (color) {
    return glowSprite(color, 96, smallRatio);
  });
  if (id === 'sakura_night') {
    for (i = 0; i < Math.round(54 * density); i++) petals.push({
      x: randomBetween(-30, width + 30), y: Math.random() * height,
      depth: randomBetween(0.3, 1), rotation: Math.random() * 7,
      spin: randomBetween(-0.8, 0.8), phase: Math.random() * 7
    });
    for (i = 0; i < Math.round(19 * density); i++) fireflies.push({
      x: Math.random() * width, y: height * randomBetween(0.48, 0.98),
      phase: Math.random() * 7, size: randomBetween(8, 20)
    });
  }
  if (id === 'cyber_tokyo') {
    for (i = 0; i < Math.round(135 * density); i++) rain.push({
      x: Math.random() * width, y: Math.random() * height, z: randomBetween(0.3, 1), color: i % 3
    });
    for (i = 0; i < Math.round(18 * density); i++) bokeh.push({
      x: Math.random() * width, y: height * randomBetween(0.4, 1.03),
      size: randomBetween(32, 120), phase: Math.random() * 7, color: i % 3
    });
  }
  var cloudSprite = id === 'shinkai_sky' ? makeCloud(smallRatio) : null;
  if (cloudSprite) {
    for (i = 0; i < 6; i++) clouds.push({
      x: width * (i / 4 - 0.35), y: height * randomBetween(0.23, 0.69),
      width: width * randomBetween(0.7, 1.35), speed: randomBetween(3, 9), alpha: randomBetween(0.5, 0.95)
    });
  }
  var streak = makeSurface(240, 16, smallRatio, function (c) {
    var g = c.createLinearGradient(0, 0, 240, 0);
    g.addColorStop(0, 'rgba(131,186,255,0)'); g.addColorStop(0.75, 'rgba(148,207,255,0.4)'); g.addColorStop(1, '#f1f6ff');
    c.fillStyle = g; c.beginPath(); c.moveTo(0, 8); c.lineTo(237, 5.8); c.lineTo(240, 8); c.lineTo(237, 10.2); c.closePath(); c.fill();
  });
  var meteor = null, untilMeteor = id === 'shinkai_sky' ? 3 : randomBetween(7, 15);
  function drawMeteor(c, dt) {
    untilMeteor -= dt;
    if (!meteor && untilMeteor <= 0) {
      meteor = { x: width * randomBetween(0.1, 0.65), y: -25, life: 0, duration: id === 'shinkai_sky' ? 3.6 : 1.2 };
      untilMeteor = randomBetween(11, 24);
    }
    if (!meteor) return;
    meteor.life += dt;
    meteor.x += dt * (id === 'shinkai_sky' ? 105 : 310);
    meteor.y += dt * (id === 'shinkai_sky' ? 61 : 180);
    c.save(); c.translate(meteor.x, meteor.y); c.rotate(0.53);
    c.globalAlpha = Math.max(0, Math.min(1, meteor.life * 3, (meteor.duration - meteor.life) * 2));
    var length = id === 'shinkai_sky' ? 205 : 105;
    c.drawImage(streak, -length, -5, length, 10); c.restore();
    if (meteor.life > meteor.duration) meteor = null;
  }
  return {
    render: function (c, time, dt) {
      c.globalAlpha = 1; c.drawImage(background, 0, 0, width, height);
      stars.forEach(function (star) {
        c.globalAlpha = 0.25 + (Math.sin(time * star.speed + star.phase) + 1) * 0.3;
        c.fillStyle = '#e1eaff'; c.fillRect(star.x, star.y, star.radius, star.radius);
      });
      clouds.forEach(function (cloud) {
        cloud.x += dt * cloud.speed;
        if (cloud.x > width + 20) cloud.x = -cloud.width;
        c.globalAlpha = cloud.alpha;
        c.drawImage(cloudSprite, cloud.x, cloud.y, cloud.width, cloud.width * 0.28);
      });
      if (id !== 'cyber_tokyo') drawMeteor(c, dt);
      petals.forEach(function (p) {
        p.x += dt * (12 + p.depth * 19 + Math.sin(time * 0.42 + p.phase) * 13);
        p.y += dt * (12 + p.depth * 24); p.rotation += dt * p.spin;
        if (p.y > height + 25) { p.y = -25; p.x = randomBetween(-width * 0.15, width); }
        if (p.x > width + 35) p.x = -30;
        var size = 6 + p.depth * 13;
        c.save(); c.translate(p.x, p.y); c.rotate(p.rotation);
        c.scale(0.23 + Math.abs(Math.cos(time * 0.7 + p.phase)) * 0.77, 1);
        c.globalAlpha = 0.35 + p.depth * 0.6;
        c.drawImage(petalSprite, -size / 2, -size / 2, size, size * 1.18); c.restore();
      });
      fireflies.forEach(function (fly) {
        c.globalAlpha = 0.1 + Math.pow((Math.sin(time * 1.2 + fly.phase) + 1) / 2, 2) * 0.8;
        c.drawImage(fireflySprite, fly.x + Math.sin(time * 0.4 + fly.phase) * 18, fly.y + Math.cos(time * 0.27 + fly.phase) * 12, fly.size, fly.size);
      });
      bokeh.forEach(function (b) {
        c.globalAlpha = 0.45 + Math.sin(time * 0.35 + b.phase) * 0.15;
        c.drawImage(bokehSprites[b.color], b.x - b.size / 2 + Math.sin(time * 0.1 + b.phase) * 10, b.y - b.size / 2, b.size, b.size);
      });
      var rainColors = ['#e993cf', '#82e6f2', '#ad9be5'];
      for (var color = 0; color < 3; color++) {
        c.strokeStyle = rainColors[color]; c.lineWidth = 0.85; c.beginPath();
        rain.forEach(function (drop) {
          if (drop.color !== color) return;
          drop.y += dt * (260 + drop.z * 420); drop.x -= dt * (65 + drop.z * 110);
          if (drop.y > height + 30) { drop.y = -30; drop.x = randomBetween(0, width + 100); }
          if (drop.x < -30) drop.x = width + 30;
          var length = 7 + drop.z * 21;
          c.moveTo(drop.x, drop.y); c.lineTo(drop.x - length * 0.26, drop.y + length);
        });
        c.globalAlpha = 0.32; c.stroke();
      }
      c.globalAlpha = 1;
    },
    dispose: function () {
      [background, petalSprite, fireflySprite, cloudSprite, streak].concat(bokehSprites).forEach(function (surface) {
        if (surface) { surface.width = 1; surface.height = 1; }
      });
      stars.length = petals.length = fireflies.length = rain.length = bokeh.length = clouds.length = 0;
    }
  };
}
