let gulp         = require('gulp'),
    concat       = require('gulp-concat'),
    include      = require('gulp-include'),
    plumber      = require('gulp-plumber'),
    uglify       = require('gulp-uglify'),
    yaml         = require('gulp-yaml'),
    browserSync  = require('browser-sync'),
    cp           = require('child_process'),
    del          = require('del'),
    fs           = require('fs'),
    path         = require('path'),
    sharp        = require('sharp');

const { pipeline } = require('node:stream');
const { promisify } = require('node:util');
const pipelineAsync = promisify(pipeline);

/**
 * Notify
 * 
 * Show a notification in the browser's corner.
 * 
 * @param {*} message 
 */
function notify(message) {
  browserSync.notify(message);
}

/**
 * Config Task
 * 
 * Build the main YAML config file.
 */
function config() {
  return gulp.src('src/yml/_config.yml')
    .pipe(include())
    .on('error', console.error)
    .pipe(gulp.dest('./'));
}

/**
 * Jekyll Task
 * 
 * Build the Jekyll Site.
 * 
 * @param {*} done 
 */
function jekyll(done) {
  notify('Building Jekyll...');
  let bundle = process.platform === "win32" ? "bundle.bat" : "bundle";
  return cp
    .spawn(bundle, ['exec', 'jekyll build'], { stdio: 'inherit' })
    .on('close', done);
}

/**
 * Server Task
 * 
 * Launch server using BrowserSync.
 * 
 * @param {*} done 
 */
function server(done) {
  browserSync({
    server: {
      baseDir: '_site'
    }
  });
  done();
}

/**
 * Reload Task
 * 
 * Reload page with BrowserSync.
 * 
 * @param {*} done 
 */
function reload(done) {
  notify('Reloading...');
  browserSync.reload();
  done();
}

/**
 * Theme Tasks
 * 
 * These three tasks are responsible for:
 * 1. Converting src/yml/theme.yml to src/tmp/theme.json
 * 2. Converting src/tmp/theme.json to _sass/_theme.scss
 * 3. Deleting src/tmp
 * 
 * With these tasks we can apply the theme colors to SVGs and CSS elements using
 * just the src/yml/theme.yml file.
 */

function yamlTheme() {
  return gulp.src('src/yml/theme.yml')
    .pipe(yaml({ schema: 'DEFAULT_SAFE_SCHEMA' }))
    .pipe(gulp.dest('src/tmp/'));
}

function jsonTheme(done) {
  const theme = JSON.parse(fs.readFileSync('src/tmp/theme.json', 'utf8'));
  const entries = Object.entries(theme).map(([key, value]) => `  ${key}: ${value}`);
  const scss = `$theme: (\r\n${entries.join(',\r\n')}\r\n);`;
  fs.writeFileSync('_sass/_theme.scss', scss);
  done();
}

function cleanTheme() {
  return del(['src/tmp']);
}

const theme = gulp.series(yamlTheme, jsonTheme, cleanTheme);

/**
 * Main JS Task
 * 
 * All regular .js files are collected, minified and concatonated into one
 * single scripts.min.js file
 */
function mainJs() {
  notify('Building JS files...');
  return gulp.src('src/js/main/**/*.js')
    .pipe(uglify())
    .pipe(concat('scripts.min.js'))
    .pipe(plumber())
    .pipe(gulp.dest('_site/assets/js/'))
    .pipe(browserSync.reload({ stream: true }))
    .pipe(gulp.dest('assets/js'));
}

/**
 * Preview JS Task
 * 
 * Copy preview JS files to the assets folder.
 */
function previewJs() {
  notify('Copying preview files...');
  return gulp.src('src/js/preview/**/*.*')
    .pipe(gulp.dest('assets/js/'));
}

/**
 * JavaScript Task
 * 
 * Run all the JS related tasks.
 */
const js = gulp.parallel(mainJs, previewJs);

/**
 * Images Task
 * 
 * All JPG/PNG images are optimized with sharp and copied to the assets
 * folder. Animated GIFs are copied as-is, since re-encoding them would
 * destroy the animation.
 */
async function images() {
  notify('Copying image files...');
  const { Transform } = require('stream');

  const optimize = new Transform({
    objectMode: true,
    async transform(file, enc, cb) {
      try {
        const ext = path.extname(file.path).toLowerCase();
        if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
          let image = sharp(file.contents);
          image = ext === '.png'
            ? image.png({ compressionLevel: 9 })
            : image.jpeg({ progressive: true, quality: 80 });
          const optimized = await image.toBuffer();
          // Keep the original whenever the re-encoded file is not smaller.
          if (optimized.length < file.contents.length) {
            file.contents = optimized;
          }
        }
        cb(null, file);
      } catch (err) {
        cb(err);
      }
    }
  });

  // `encoding: false` makes vinyl-fs treat the file contents as raw bytes
  // instead of decoding them as UTF-8 text (its default). Without this, the
  // binary image data is mangled (invalid bytes become U+FFFD replacement
  // chars) before it ever reaches sharp.
  await pipelineAsync(
    gulp.src('src/img/**/*.{jpg,jpeg,png,gif}', { encoding: false }),
    plumber(),
    optimize,
    gulp.dest('assets/img/')
  );
}

/**
 * Watch Task
 * 
 * Watch files to run proper tasks.
 */
function watch() {
  // Watch YAML files for changes & recompile
  gulp.watch(['src/yml/*.yml', '!src/yml/theme.yml'], gulp.series(config, jekyll, reload));

  // Watch theme file for changes, rebuild styles & recompile
  gulp.watch(['src/yml/theme.yml'], gulp.series(theme, config, jekyll, reload));

  // Watch SASS files for changes & rebuild styles
  gulp.watch(['_sass/**/*.scss'], gulp.series(jekyll, reload));

  // Watch JS files for changes & recompile
  gulp.watch('src/js/main/**/*.js', mainJs);

  // Watch preview JS files for changes, copy files & reload
  gulp.watch('src/js/preview/**/*.js', gulp.series(previewJs, reload));

  // Watch images for changes, optimize & recompile
  gulp.watch('src/img/**/*', gulp.series(images, config, jekyll, reload));

  // Watch html/md files, rebuild config, run Jekyll & reload BrowserSync
  gulp.watch(['*.html', '_includes/*.html', '_layouts/*.html', '_posts/*', '_authors/*', 'pages/*', 'category/*'], gulp.series(config, jekyll, reload));
}

/**
 * Default Task
 *
 * Running just `gulp` will:
 * - Compile the theme, SASS and JavaScript files
 * - Optimize and copy images to its folder
 * - Build the config file
 * - Compile the Jekyll site
 * - Launch BrowserSync & watch files
 */
exports.default = gulp.series(gulp.parallel(js, theme, images), config, jekyll, gulp.parallel(server, watch));

/**
 * Build Task
 * 
 * Running just `gulp build` will:
 * - Compile the theme, SASS and JavaScript files
 * - Optimize and copy images to its folder
 * - Build the config file
 * - Compile the Jekyll site
 */
exports.build = gulp.series(gulp.parallel(js, theme, images), config, jekyll);
