#feature-id GraXpert Bridge : Utilities > GraXpert Bridge
#feature-info  Runs your installed GraXpert on the active image or on a whole folder: background extraction, denoising and deconvolution. The script contains no GraXpert code, model or data, it only starts your own GraXpert executable.

/*
 * Copyright (c) 2026 赵思浩
 * MIT License - see LICENSE
 *
 * Tested with GraXpert 3.1.0rc2. Facts confirmed against that build:
 *   - the log goes to stderr, stdout stays empty;
 *   - -ai_version rejects "latest", it wants n.n.n (or the argument omitted);
 *   - a 16 bit integer TIFF makes GraXpert hang forever with no log output at
 *     all, so the intermediate image is always written as 32 bit float;
 *   - the FITS result holds one plane per channel, rows top to bottom, and a
 *     3 channel result comes back in R, G, B order when the input was R, G, B.
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

var PREFIX  = "GraXpertBridge";
var VERSION = "1.0.0";

// Where GraXpert usually installs itself. These are only guesses used when the
// settings hold no path; findExe() also looks for GraXpert in every user profile.
var EXE_WINDOWS = "";

var MODEL_ROOT_WINDOWS = "";

// The CLI dispatcher (-cmd ...) was introduced with GraXpert 3.x. Everything in
// this script was verified against 3.1.0rc2.
var IDLE_TIMEOUT_MS = 600000;      // stop a silent GraXpert run after ten minutes
var DOWNLOAD_IDLE_MS = 1800000;    // the same while an AI model is downloading
var MIN_CLI_VERSION = "3.0.0";

var CMD_ORDER = [ "background-extraction", "denoising", "deconv-obj", "deconv-stellar" ];


var CORRECTIONS = [ "Subtraction", "Division" ];

// GraXpert log lines that bracket an AI model download. Killing the process in
// the middle of a download leaves a corrupt model folder behind, so Abort stays
// disabled until the download finishes.
var DOWNLOAD_START = "not found locally, downloading";
var DOWNLOAD_END   = "download successful";

var BACKGROUND_FITS_SUFFIX = "_background.fits";

// ---------------------------------------------------------------------------
// Paths and strings
// ---------------------------------------------------------------------------

function isWindows() { return CoreApplication.os === "Windows"; }

function strip( s ) { return String( s ).replace( /^\s+|\s+$/g, "" ); }

function removeQuotes( s )
{
   s = strip( s );
   if ( s.length >= 2 && ( s.charAt( 0 ) == '"' || s.charAt( 0 ) == "'" ) &&
        s.charAt( 0 ) == s.charAt( s.length - 1 ) )
      s = s.substring( 1, s.length - 1 );
   return s;
}

function normalSlash( s ) { return removeQuotes( s ).replace( /\\/g, "/" ); }

function parentDir( path )
{
   path = normalSlash( path );
   var i = path.lastIndexOf( "/" );
   return i > 0 ? path.substring( 0, i ) : path;
}

function fileNameOf( path )
{
   var p = normalSlash( path );
   var i = p.lastIndexOf( "/" );
   return i >= 0 ? p.substring( i + 1 ) : p;
}

function fileStem( path )
{
   var name = File.extractName( fileNameOf( path ) );
   var ext  = File.extractExtension( name );
   if ( ext.length == 0 ) return name;
   return name.substring( 0, name.length - ext.length - 1 );
}

function padLeft( s, n )
{
   s = String( s );
   while ( s.length < n ) s = " " + s;
   return s;
}

function defaultModelRoot()
{
   if ( isWindows() )
   {
      var local = Engine.localAppDataPath !== undefined ? normalSlash( Engine.localAppDataPath ) : "";
      if ( local.length > 0 ) return local + "/GraXpert/GraXpert";
      return "C:/Users/" + CoreApplication.userName + "/AppData/Local/GraXpert/GraXpert";
   }
   return CoreApplication.homeDir + "Library/Preferences/GraXpert";
}

// Numeric candidates for the GraXpert executable, in order of preference.
function candidateExePaths()
{
   var out = [];
   var add = function( p ) { if ( p !== null && p !== undefined && p.length > 0 ) out.push( p ); };
   if ( isWindows() )
   {
      add( EXE_WINDOWS );
      var local = Engine.localAppDataPath !== undefined ? normalSlash( Engine.localAppDataPath ) : "";
      if ( local.length > 0 ) add( local + "/Programs/GraXpert/GraXpert.exe" );
      var home = normalSlash( CoreApplication.homeDir );
      add( home + "/AppData/Local/Programs/GraXpert/GraXpert.exe" );
      var other = otherUserExePaths();
      for ( var i = 0; i < other.length; ++i ) add( other[i] );
   }
   else
   {
      add( "/Applications/GraXpert.app/Contents/MacOS/GraXpert" );
      add( normalSlash( CoreApplication.homeDir ) + "/Applications/GraXpert.app/Contents/MacOS/GraXpert" );
   }
   return out;
}

// GraXpert installed for another user account of this machine.
function otherUserExePaths()
{
   var out = [];
   if ( !File.directoryExists( "C:/Users" ) ) return out;
   var ff = new FileFind;
   if ( !ff.begin( "C:/Users/*", true ) ) return out;
   do
   {
      if ( ff.isDirectory )
      {
         var p = "C:/Users/" + ff.name + "/AppData/Local/Programs/GraXpert/GraXpert.exe";
         if ( File.fileExists( p ) ) out.push( p );
      }
   }
   while ( ff.next() );
   ff.end();
   return out;
}

var isWin = isWindows();

// Missing paths must answer false, not throw: the model folder and the
// preferences file are both optional.
function fexists( path )
{
   if ( path === null || path === undefined || path.length == 0 ) return false;
   return File.exists( normalSlash( path ) );
}

function direxists( path )
{
   if ( path === null || path === undefined || path.length == 0 ) return false;
   return File.directoryExists( normalSlash( path ) );
}

function mkdir( dir )
{
   dir = normalSlash( dir );
   if ( direxists( dir ) ) return true;
   try { File.createDirectory( dir, true ); } catch ( e ) { }
   return direxists( dir );
}

// The folder part of a path with forward slashes and no trailing separator.
function dirName( path )
{
   var d = parentDir( path );
   return d.length == 0 ? "." : d;
}

function toRawText( lines )
{
   var out = "";
   for ( var i = 0; i < lines.length; ++i )
   {
      var s = String( lines[i] ).replace( /\r/g, "" ).replace( /<end>|<cbr>|<raw>|<\/raw>/g, "" );
      if ( /^\s*$/.test( s ) ) continue;
      out += s + "\n";
   }
   return out;
}

function findExe( preferred )
{
   if ( preferred !== null && preferred !== undefined )
   {
      var p = normalSlash( preferred );
      if ( p.length > 0 && File.fileExists( p ) ) return p;
   }
   var c = candidateExePaths();
   for ( var i = 0; i < c.length; ++i )
      if ( File.fileExists( c[i] ) ) return c[i];
   return null;
}

// ---------------------------------------------------------------------------
// Temporary work area
// ---------------------------------------------------------------------------

var workCounter = 0;

function makeWorkDir()
{
   var base = normalSlash( File.tempDirectory ) + "/" + PREFIX + "_" + Date.now() + "_" + ( ++workCounter );
   if ( !File.directoryExists( base ) && !File.createDirectory( base, true ) )
      throw new Error( "Cannot create the temporary folder " + base );
   return base;
}

function removeTree( dir )
{
   if ( dir == null || !File.directoryExists( dir ) ) return;
   var ff = new FileFind;
   if ( ff.begin( dir + "/*", false ) )
   {
      do
      {
         var p = dir + "/" + ff.name;
         if ( ff.isDirectory )
         {
            try { removeTree( p ); } catch ( e ) { }
         }
         else
         {
            try { File.removeFile( p ); } catch ( e ) { }
         }
      }
      while ( ff.next() );
      ff.end();
   }
   try { File.removeEmptyDirectory( dir ); } catch ( e ) { }
}

function cleanWorkDir( dir )
{
   try { removeTree( dir ); } catch ( e ) { }
}

// ---------------------------------------------------------------------------
// Running GraXpert
// ---------------------------------------------------------------------------

function UserAbortError() { this.message = "Aborted by the user."; }
UserAbortError.prototype = new Error;

// Runs the GraXpert executable and returns { exitCode, log }. 'showLogs' mirrors
// GraXpert's own log to the console; otherwise only the tail is reported on a
// failure.
// Asks GraXpert to stop, then forces it. Terminate() alone only sends WM_CLOSE on
// Windows, which a console program without a message loop never sees.
function Stop( P )
{
   // PixInsight scripts use the Qt camel case here (BPP-testsRunner.js:294, 305):
   // isRunning is a property, terminate() is a slot, and there is no kill().
   try { if ( P.isRunning ) P.terminate(); } catch ( e ) { }
   var waited = 0;
   while ( waited < 3000 )
   {
      try { if ( P.waitForFinished( 250 ) ) return; } catch ( e ) { return; }
      try { if ( !P.isRunning ) return; } catch ( e ) { return; }
      CoreApplication.processEvents();
      waited += 250;
   }
   warn( "GraXpert did not stop. Close it from the task manager if it stays busy." );
}

function runProcess( exe, args, showLogs )
{
   var buf = "", downloading = false, lastGrowth = new Date().getTime();
   var P = new ExternalProcess;
   var sink = function( s ) { buf += s; lastGrowth = new Date().getTime(); if ( showLogs ) console.write( s ); };
   P.onStandardOutputDataAvailable = function() { sink( String( P.stdout ) ); };
   P.onStandardErrorDataAvailable  = function() { sink( String( P.stderr ) ); };
   if ( showLogs )
      console.noteln( "<end><cbr><br><raw>" + exe + " " + args.join( " " ) + "</raw>" );
   P.start( exe, args );
   if ( !P.waitForStarted() )
      throw new Error( "Cannot start GraXpert: " + exe +
                       "\nCheck the path in the GraXpert Bridge settings." );
   console.abortEnabled = true;
   try
   {
      while ( !P.waitForFinished( 250 ) )
      {
         CoreApplication.processEvents();
         var d = buf.lastIndexOf( DOWNLOAD_START ) > buf.lastIndexOf( DOWNLOAD_END );
         // A failed model download is still reported as "download successful", after
         // which GraXpert sits forever with no further output. Silence is the only
         // reliable signal, so a run that prints nothing for a long time is stopped
         // instead of blocking PixInsight until the user kills it by hand.
         if ( new Date().getTime() - lastGrowth > ( d || downloading ? DOWNLOAD_IDLE_MS : IDLE_TIMEOUT_MS ) )
         {
            Stop( P );
            throw new Error( "GraXpert stopped responding: no output for " +
                             Math.round( ( new Date().getTime() - lastGrowth ) / 1000 ) + " seconds.\n" +
                             ( d || downloading ?
                               "An AI model download appears to have failed. Delete the incomplete model folder under\n" +
                               defaultModelRoot() + " and run again with a working connection." :
                               "The last lines of its log were:\n" + tail( buf, 12 ) ) );
         }
         if ( d != downloading )
         {
            downloading = d;
            console.abortEnabled = !d;
            if ( d )
               warn( "Downloading an AI model. Abort is disabled until the download completes." );
            else
               info( "AI model download completed." );
         }
         if ( !downloading && console.abortRequested )
         {
            // Stop() rather than Kill(): ask GraXpert to close, force only after three seconds.
            Stop( P );
            throw new UserAbortError;
         }
      }
   }
   finally
   {
      console.abortEnabled = false;
   }
   return { exitCode: P.exitCode, log: buf };
}

var versionCache = {};

// "GraXpert version: 3.1.0rc2 release: Umbriel" -> { version:"3.1.0rc2", build:"Umbriel" }
function exeVersion( exe, showLogs )
{
   if ( exe in versionCache )
      return versionCache[exe];
   var r = runProcess( exe, [ "-v" ], showLogs );
   var m = /version:\s*([0-9][^\s]*)/i.exec( r.log );
   if ( m === null )
      throw new Error( "Cannot determine the GraXpert version of " + exe + tail( r.log, 8 ) );
   var b = /release:\s*(\S+)/i.exec( r.log );
   var v = { version: m[1], build: b !== null ? b[1] : "" };
   versionCache[exe] = v;
   return v;
}

function versionTriple( s )
{
   var m = /^(\d+(?:\.\d+)*)/.exec( s );
   return m !== null ? m[1] : "0";
}

function compareVersions( a, b )
{
   var x = versionTriple( a ).split( "." ), y = versionTriple( b ).split( "." );
   var n = Math.max( x.length, y.length );
   for ( var i = 0; i < n; ++i )
   {
      var xi = i < x.length ? parseInt( x[i], 10 ) : 0;
      var yi = i < y.length ? parseInt( y[i], 10 ) : 0;
      if ( xi != yi ) return xi < yi ? -1 : 1;
   }
   return 0;
}

// Throws unless 'exe' is a GraXpert build that supports the CLI options used
// here. Returns the version record.
function ensureExe( exe, showLogs )
{
   if ( exe === null || exe === undefined || exe.length == 0 )
      throw new Error( "No GraXpert executable selected." );
   if ( !File.fileExists( exe ) )
      throw new Error( "GraXpert was not found at:\n" + exe +
                       "\nUse the folder button next to the path to point the script at GraXpert.exe." );
   var v = exeVersion( exe, showLogs );
   if ( compareVersions( v.version, MIN_CLI_VERSION ) < 0 )
      throw new Error( "GraXpert " + v.version + " is too old. The command line interface needs " +
                       MIN_CLI_VERSION + " or newer." );
   return v;
}

function versionLabel( v )
{
   return "GraXpert " + v.version + ( v.build.length > 0 ? " (" + v.build + ")" : "" );
}

// Local AI model folders, newest first. Informative only: an empty entry means
// "whatever GraXpert picks on its own".
function installedModels( modelRoot, command )
{
   var folder = {
      "background-extraction" : "background-extraction-ai-models",
      "denoising"             : "denoise-ai-models",
      "deconv-obj"            : "deconvolution-object-ai-models",
      "deconv-stellar"        : "deconvolution-stellar-ai-models"
   }[command];
   if ( folder === undefined || modelRoot === null || modelRoot === undefined ||
        modelRoot.length == 0 )
      return [];
   var dir = normalSlash( modelRoot ) + "/" + folder;
   var names = [];
   if ( !File.directoryExists( dir ) ) return names;
   var ff = new FileFind;
   if ( ff.begin( dir + "/*", false ) )
   {
      do
      {
         if ( ff.isDirectory && File.fileExists( dir + "/" + ff.name + "/model.onnx" ) )
            names.push( ff.name );
      }
      while ( ff.next() );
      ff.end();
   }
   names.sort();
   names.reverse();
   return names;
}

var settingsCache = null;

function settings()
{
   if ( settingsCache === null ) settingsCache = Settings.read( PREFIX, DataType.String, true );
   return typeof settingsCache === "object" && settingsCache !== null ? settingsCache : {};
}

function settingValue( key, fallback )
{
   var v = settings()[key];
   return v === undefined || v === null ? fallback : v;
}

function writeSetting( key, value )
{
   Settings.write( PREFIX, DataType.String, true, key, String( value ) );
   settingsCache = Settings.read( PREFIX, DataType.String, true );
}

function tail( s, n )
{
   if ( s == null || s.length == 0 ) return "";
   if ( n === undefined ) n = 8;
   var lines = s.replace( /\s+$/, "" ).split( /\r?\n/ );
   return "\n" + lines.slice( Math.max( 0, lines.length - n ) ).join( "\n" );
}
// Image exchange between PixInsight and GraXpert
// ---------------------------------------------------------------------------
// GraXpert reads and writes FITS, and hangs without a single log line when it
// is handed a 16 bit integer TIFF, so the intermediate image is always written
// as 32 bit float and not normalized. PixInsight keeps its linear data as 32
// bit float too, so nothing is rescaled on either side.
// ===========================================================================

function removeFileIfAny( path )
{
   try { if ( File.exists( path ) ) File.removeFile( path ); } catch ( e ) { }
}

// Writes a view as a 32 bit float TIFF. Returns the path.
function writeTiff( view, path )
{
   removeFileIfAny( path );
   view.image.saveAs( path, view.image.isColor, false, false, false, "TIFF", 32, true );
   if ( !File.exists( path ) )
      throw new Error( "PixInsight could not write the intermediate image: " + path );
   return path;
}

// ---------------------------------------------------------------------------
// FITS reading
// ---------------------------------------------------------------------------

// Byte access to a ByteArray (the type File.readFile returns) plus the handful
// of bit level decoders the FITS reader needs.
function bytesOf( data )
{
   function byteAt( i ) { return data.charCodeAt( i ) & 0xFF; }

   function u16( o ) { return (byteAt( o ) << 8) | byteAt( o + 1 ); }

   function u32( o )
   {
      return byteAt( o ) * 16777216 + (byteAt( o + 1 ) << 16) + (byteAt( o + 2 ) << 8) + byteAt( o + 3 );
   }

   // FITS is big endian: the IEEE-754 fields are assembled explicitly instead of
   // trusting a native Float32Array view of the buffer.
   function f32( o )
   {
      var b0 = byteAt( o ), b1 = byteAt( o + 1 );
      var sign = (b0 & 0x80) ? -1 : 1;
      var exponent = ((b0 & 0x7F) << 1) | ((b1 & 0x80) >> 7);
      var mantissa = ((b1 & 0x7F) << 16) | (byteAt( o + 2 ) << 8) | byteAt( o + 3 );
      if ( mantissa == 0 && exponent == 0 ) return sign * 0;
      if ( exponent == 0 )
         return sign * (mantissa / 8388608) * Math.pow( 2, -126 );
      if ( exponent == 255 ) return mantissa == 0 ? sign * Infinity : NaN;
      return sign * (1 + mantissa / 8388608) * Math.pow( 2, exponent - 127 );
   }

   function f64( o )
   {
      var b0 = byteAt( o ), b1 = byteAt( o + 1 );
      var sign = (b0 & 0x80) ? -1 : 1;
      var exponent = ((b0 & 0x7F) << 4) | ((b1 & 0xF0) >> 4);
      var hiMantissa = ((b1 & 0x0F) * 4294967296) + u32( o + 2 );
      if ( hiMantissa == 0 && exponent == 0 ) return sign * 0;
      if ( exponent == 0 )
         return sign * (hiMantissa / 4503599627370496) * Math.pow( 2, -1022 );
      if ( exponent == 2047 ) return hiMantissa == 0 ? sign * Infinity : NaN;
      return sign * (1 + hiMantissa / 4503599627370496) * Math.pow( 2, exponent - 1023 );
   }

   // Fast paths for the two types GraXpert writes. A TypedArray cannot be built on
   // top of a string, so the bytes go through one aligned copy buffer.
   var scratch = null;
   function nativePlane( bitpix, offset, count )
   {
      var bpe = bitpix == -32 ? 4 : (bitpix == -64 ? 8 : 0);
      if ( bpe == 0 ) return null;
      if ( scratch === null || scratch.byteLength < 65536 ) scratch = new ArrayBuffer( 65536 );
      var plane = new Float32Array( count );
      for ( var s = 0; s < count; ++s )
      {
         var o = offset + s * bpe;
         scratch = scratch.byteLength < bpe ? new ArrayBuffer( bpe ) : scratch;
         var u8 = new Uint8Array( scratch, 0, bpe );
         for ( var k = 0; k < bpe; ++k ) u8[ k ] = byteAt( o + k );
         plane[ s ] = bpe == 4 ? new DataView( scratch, 0, 4 ).getFloat32( 0, false )
                               : new DataView( scratch, 0, 8 ).getFloat64( 0, false );
      }
      return plane;
   }

   function i32( o )
   {
      var v = u32( o );
      return v >= 2147483648 ? v - 4294967296 : v;
   }

   return { byteAt: byteAt, u16: u16, u32: u32, f32: f32, f64: f64, i32: i32,
            nativePlane: nativePlane };
}

// Reads a FITS file written by GraXpert: SIMPLE primary image, BITPIX -32
// (GraXpert writes single precision float), 2 or 3 dimensions, R,G,B planes in
// that order for color data. Returns
//   { width, height, channels, data: [ Float32Array, ... ] }
// each plane in row major order, the same order Image.setSamples expects.
function readFits( path )
{
   if ( !File.exists( path ) )
      throw new Error( "Missing file: " + path );
   var bytes = File.readFile( path );
   var size = bytes.length;
   if ( size < 2880 )
      throw new Error( "Not a FITS file: " + path );
   var b = bytesOf( bytes );

   // Header: 80 byte cards. The data start is computed from the full card count
   // rounded up to the next 2880 byte block, never from the END position alone.
   var cards = [], pos = 0, nCards = 0;
   while ( pos + 80 <= size )
   {
      var card = "";
      for ( var i = 0; i < 80; ++i ) card += String.fromCharCode( b.byteAt( pos + i ) );
      pos += 80;
      cards.push( card );
      if ( card.substring( 0, 8 ).replace( /^\s+|\s+$/g, "" ) == "END" ) break;
      if ( ++nCards > 20000 ) break;
   }
   var hdrLen = Math.ceil( pos / 2880 ) * 2880;

   function key( card ) { return card.substring( 0, 8 ).replace( /^\s+|\s+$/g, "" ); }
   function valueOf( name )
   {
      for ( var c = 0; c < cards.length; ++c )
         if ( key( cards[c] ) == name )
         {
            var v = cards[c].substring( 10, 30 ).replace( /^\s+|\s+$/g, "" );
            if ( v.charAt( 0 ) == "'" ) return v.substring( 1, v.lastIndexOf( "'" ) ).replace( /^\s+|\s+$/g, "" );
            return v;
         }
      return "";
   }

   if ( key( cards[0] ) != "SIMPLE" && key( cards[0] ) != "XTENSION" )
      throw new Error( "Not a FITS file: " + path );

   var bitpix = parseInt( valueOf( "BITPIX" ), 10 );
   var n1 = parseInt( valueOf( "NAXIS1" ), 10 );
   var n2 = parseInt( valueOf( "NAXIS2" ), 10 );
   var n3 = parseInt( valueOf( "NAXIS3" ), 10 );
   if ( isNaN( n3 ) || n3 < 1 ) n3 = 1;
   if ( !(n1 > 0) || !(n2 > 0) )
      throw new Error( "Unsupported FITS geometry in " + path );

   var bscale = parseFloat( valueOf( "BSCALE" ) );
   var bzero  = parseFloat( valueOf( "BZERO" ) );
   if ( isNaN( bscale ) ) bscale = 1;
   if ( isNaN( bzero ) ) bzero = 0;

   var planeSize = n1 * n2;
   var bpe = Math.abs( bitpix ) / 8;                 // bytes per sample
   if ( bpe != 1 && bpe != 2 && bpe != 4 && bpe != 8 )
      throw new Error( "Unsupported BITPIX in " + path + ": " + bitpix );

   var planes = [];
   for ( var p = 0; p < n3; ++p )
   {
      var base = hdrLen + p * planeSize * bpe;
      if ( base + planeSize * bpe > size )
         throw new Error( "The FITS file is shorter than its header says: " + path );
      var fast = b.nativePlane( bitpix, base, planeSize );
      if ( fast !== null )
      {
         planes.push( fast );
         continue;
      }
      var plane = new Float32Array( planeSize );
      for ( var s = 0; s < planeSize; ++s )
      {
         var o = base + s * bpe, v;
         if ( bitpix == -32 )       v = b.f32( o );
         else if ( bitpix == -64 )  v = b.f64( o );
         else if ( bitpix == 16 )   v = b.u16( o );
         else if ( bitpix == 32 )   v = b.i32( o );
         else                       v = b.byteAt( o );
         if ( bitpix == 16 ) if ( v >= 32768 ) v -= 65536;
         plane[ s ] = (bscale == 1 && bzero == 0) ? v : v * bscale + bzero;
      }
      planes.push( plane );
   }
   return { width: n1, height: n2, channels: n3, data: planes };
}

// ---------------------------------------------------------------------------
// FITS to PixInsight
// ---------------------------------------------------------------------------

// Creates a new window from FITS data. Returns the ImageWindow (still hidden).
function fitsToNewWindow( f, id )
{
   var window = new ImageWindow( new Image( f.width, f.height, f.channels, 32, true, f.channels > 1 ),
                                 id === undefined ? "GraXpert" : id );
   window.mainView.beginProcess( UndoFlag.NoSwapFile );
   try
   {
      var image = window.mainView.image;
      for ( var c = 0; c < f.channels; ++c )
         image.setSamples( f.data[c], c, 0, f.width, f.height );
   }
   finally
   {
      window.mainView.endProcess();
   }
   return window;
}

// GraXpert pads every image up to a multiple of its inference tile (256 pixels)
// with a reflected border and writes the padded result back. This cuts that
// border off again so the result lines up with the image that was sent.
function cropFits( f, width, height )
{
   if ( f.width == width && f.height == height )
      return f;
   if ( f.width < width || f.height < height )
      throw new Error( "GraXpert returned a smaller image than it was given: " + f.width + "x" +
                       f.height + " against " + width + "x" + height + "." );
   var cropped = { width: width, height: height, channels: f.channels, data: [] };
   for ( var c = 0; c < f.channels; ++c )
   {
      var plane = new Float32Array( width * height );
      var from = f.data[c];
      for ( var y = 0; y < height; ++y )
      {
         var source = y * f.width;
         var target = y * width;
         for ( var x = 0; x < width; ++x )
            plane[target + x] = from[source + x];
      }
      cropped.data.push( plane );
   }
   return cropped;
}

// Reads a result as GraXpert wrote it and trims it to the geometry of 'view'.
// The two geometries can legitimately differ by the padded border; anything
// else is a real surprise and is refused.
function readFitsForView( path, view )
{
   var f = readFits( path );
   var image = view.image;
   if ( image.width != f.width || image.height != f.height || image.numberOfChannels != f.channels )
   {
      f = cropFits( f, image.width, image.height );
      if ( image.numberOfChannels != f.channels )
         throw new Error( "GraXpert changed the image geometry: " + f.width + "x" + f.height + "x" +
                          f.channels + " against " + image.width + "x" + image.height + "x" +
                          image.numberOfChannels + "." );
   }
   return f;
}

// Copies the pixels of a FITS file into an existing view in place, as one undo
// step. Refuses to change the geometry of the target.
function copyFitsIntoWindow( path, view )
{
   var f = readFitsForView( path, view );
   var image = view.image;
   if ( image.width != f.width || image.height != f.height || image.numberOfChannels != f.channels )
      throw new Error( "GraXpert changed the image geometry: " + f.width + "x" + f.height + "x" +
                       f.channels + " against " + image.width + "x" + image.height + "x" +
                       image.numberOfChannels + "." );
   view.beginProcess( UndoFlag.NoSwapFile );
   try
   {
      for ( var c = 0; c < f.channels; ++c )
         view.image.setSamples( f.data[c], c, 0, f.width, f.height );
   }
   finally
   {
      view.endProcess();
   }
}

// Opens a FITS file as a shown window (the last PixInsight step of a run).
function fitsToShownWindow( path, id )
{
   var window = fitsToNewWindow( readFits( path ), id );
   window.show();
   return window;
}

// Writes FITS data to an image file PixInsight can read again (a 32 bit float
// TIFF), so a folder run leaves result files PixInsight owns formats for.
// 'width' and 'height', when given, trim the padded border GraXpert adds.
function fitsToTiff( fitsPath, tifPath, width, height )
{
   var f = readFits( fitsPath );
   if ( width !== undefined && height !== undefined )
      f = cropFits( f, width, height );
   var window = fitsToNewWindow( f );
   try
   {
      removeFileIfAny( tifPath );
      window.mainView.image.saveAs( tifPath, window.mainView.image.isColor, false, false, false, "TIFF", 32, true );
   }
   finally
   {
      window.forceClose();
   }
   if ( !File.exists( tifPath ) )
      throw new Error( "PixInsight could not write the result: " + tifPath );
}

// ===========================================================================
// Engine: commands, pipelines, single image and folder runs
// ---------------------------------------------------------------------------
// GraXpert is a command line tool: one invocation does one job on one file and
// writes a new file. The engine turns the lines of the pipeline into a chain of
// invocations, each one reading the result of the previous one, and copies the
// final result back into PixInsight.
// ===========================================================================

// Extensions a folder run feeds to GraXpert. Anything else is reported and
// skipped instead of being handed over (16 bit TIFF in particular hangs
// GraXpert 3.1 with an empty log).
var FOLDER_EXTENSIONS = [ ".tif", ".tiff", ".fits", ".fit", ".fts", ".xisf", ".png", ".jpg", ".jpeg" ];

function fileExtension( path )
{
   var n = strip( path );
   var dot = n.lastIndexOf( "." );
   if ( dot < 1 ) return "";
   return n.substring( dot ).toLowerCase();
}

function isAcceptedImage( name )
{
   return FOLDER_EXTENSIONS.indexOf( fileExtension( name ) ) >= 0;
}

// Image files of a folder, non recursive, in name order. Returns null when the
// folder cannot be read.
function listFolderImages( folder )
{
   folder = normalSlash( folder );
   if ( !direxists( folder ) ) return null;
   var out = [];
   var find = new FileFind;
   if ( find.begin( folder + "/*" ) )
   {
      do
      {
         if ( !find.isFile ) continue;
         var n = strip( find.name );
         if ( isAcceptedImage( n ) ) out.push( n );
      }
      while ( find.next() );
      find.end();
   }
   out.sort();
   return out;
}

// Output file names of a folder run.
function FolderNaming( prefix, suffix, extension )
{
   this.prefix    = strip( prefix );
   this.suffix    = strip( suffix );
   this.extension = strip( extension );
   if ( this.extension.length > 0 && this.extension.charAt( 0 ) != "." )
      this.extension = "." + this.extension;
}

FolderNaming.prototype.nameFor = function( sourceName )
{
   var base = fileStem( sourceName );
   // An output name must never collide with an input name: "x_graxpert" run on
   // "_graxpert" files would otherwise overwrite them.
   if ( this.prefix.length > 0 && base.substring( 0, this.prefix.length ) == this.prefix )
      base = base.substr( this.prefix.length );
   return this.prefix + base + this.suffix +
          ( this.extension.length > 0 ? this.extension : fileExtension( sourceName ) );
};

// What a folder run does with the images it finds.
function FolderJob( folders, naming, outputDir )
{
   this.folders   = folders;            // array of paths, or a single path
   this.naming    = naming === undefined || naming === null ? new FolderNaming( "", "_graxpert", "" ) : naming;
   this.outputDir = normalSlash( strip( outputDir === undefined ? "" : outputDir ) );
   this.overwrite = true;
}

// Builds the plan without touching a file, so what will be done can be reported
// before the work starts. Returns { items: [ { folder, name, source, output } ] }.
FolderJob.prototype.plan = function()
{
   var items = [];
   for ( var i = 0; i < this.folders.length; ++i )
   {
      var folder = normalSlash( this.folders[i] );
      var names = listFolderImages( folder );
      if ( names === null )
         throw new Error( "Cannot read the folder: " + folder );
      if ( names.length == 0 )
      {
         warn( "No image that GraXpert can read in " + folder );
         continue;
      }
      for ( var j = 0; j < names.length; ++j )
         items.push( { folder: folder,
                       name: names[j],
                       source: folder + "/" + names[j],
                       output: this.outputPathFor( folder, names[j] ),
                       // filled in once the image is open, before the pipeline runs
                       width: 0, height: 0 } );
   }
   return { items: items };
};

FolderJob.prototype.outputPathFor = function( folder, name )
{
   var target = this.outputDir.length > 0 ? this.outputDir : folder;
   return target + "/" + this.naming.nameFor( name );
};

// Runs the pipeline over every image of the plan. Returns
// { done, failed, stopped, failures: [ { name, message } ] }.
FolderJob.prototype.run = function( exe, commands, options )
{
   var opt = options === undefined || options === null ? {} : options;
   if ( this.outputDir.length > 0 && !mkdir( this.outputDir ) )
      throw new Error( "Cannot create the output folder: " + this.outputDir );

   var plan = this.plan();
   var result = { done: 0, failed: 0, stopped: false, failures: [] };
   var total = plan.items.length;
   for ( var k = 0; k < total; ++k )
   {
      var item = plan.items[k];
      var source = null;
      try
      {
         var opened = ImageWindow.open( item.source );
         if ( opened.length == 0 || opened[0].mainView.isNull )
            throw new Error( "PixInsight cannot open this file." );
         source = opened[0];
         item.width = source.mainView.image.width;
         item.height = source.mainView.image.height;
         progress( "[" + ( k + 1 ) + "/" + total + "] " + item.name );

         if ( File.exists( item.output ) && !this.overwrite )
         {
            info( "Skipped, the result exists: " + this.naming.nameFor( item.name ) );
            continue;
         }

         var work = makeWorkDir();
         try
         {
            var last = writeTiff( source.mainView, work + "/in.tif" );
            for ( var c = 0; c < commands.length; ++c )
            {
               var cmd = commands[c];
               cmd.batch = true;
               var base = work + "/step" + padLeft( c + 1, 2 );
               var r = cmd.execute( exe, last, base, opt.showLogs === true );
               if ( r.exitCode != 0 )
                  throw new Error( cmd.toolName() + ": GraXpert returned " + r.exitCode + tail( r.log, 12 ) );
               if ( !File.exists( r.fits ) )
                  throw new Error( cmd.toolName() + ": GraXpert wrote no result." );
               last = r.fits;
            }
            fitsToTiff( last, work + "/final.tif", item.width, item.height );
            removeFileIfAny( item.output );
            File.copyFile( item.output, work + "/final.tif" );
            if ( !File.exists( item.output ) )
               throw new Error( "Cannot write the result: " + item.output );
         }
         finally
         {
            removeTree( work );
         }
         result.done += 1;
         info( "OK   " + item.name + "  ->  " + File.extractName( item.output ) );
         if ( opt.keepSourceOpen !== true ) source.forceClose();
         source = null;
         if ( opt.showResults !== false ) ImageWindow.open( item.output );
      }
      catch ( e )
      {
         if ( e instanceof UserAbortError )
         {
            result.stopped = true;
            if ( source !== null ) { try { source.forceClose(); } catch ( x ) { } }
            break;
         }
         result.failed += 1;
         result.failures.push( { name: item.name, message: String( e.message || e ) } );
         warn( "FAILED " + item.name + ": " + String( e.message || e ) );
      }
      finally
      {
         if ( source !== null ) { try { source.forceClose(); } catch ( e ) { } }
      }
   }
   return result;
};

// Progress of a long run: the dialog shows it in its log, a script without a
// dialog shows it in the Process Console.
function progress( message )
{
   if ( consoleSink !== null ) emit( "<raw>" + String( message ) + "</raw>", false );
   else { try { console.writeln( message ); } catch ( e ) { } }
}

// ---------------------------------------------------------------------------
// One GraXpert step
// ---------------------------------------------------------------------------

// A command of a pipeline: the tool, the values of the step, and what it takes
// to run it once on a file.
function Command( tool, state )
{
   this.tool  = tool;
   this.state = cloneState( state === undefined || state === null ? tool.newState() : state );
   if ( this.state._command === undefined )
      this.state._command = tool.commandOf === undefined ? tool.command : tool.commandOf( this.state );
   if ( this.state.gpu === undefined ) this.state.gpu = true;
   this.batch = false;                  // set for folder runs: -batch_size applies there
}

Command.prototype.command = function() { return this.state._command; };

Command.prototype.toolName = function() { return this.tool.title; };

Command.prototype.describe = function()
{
   return this.tool.heading + ": " + this.tool.summary( this.state );
};

// Runs the step on 'inputPath', writing 'outputBase' + ".fits". A GPU failure is
// retried once on the CPU: GraXpert exits with an error a few lines in when the
// graphics card cannot run the model.
Command.prototype.execute = function( exe, inputPath, outputBase, showLogs )
{
   // GraXpert treats -output as the base name of the result: it appends ".fits"
   // itself and does not look at an extension already there, which is how an
   // earlier version of this script produced "step01.fits.fits".
   var out = outputBase + ".fits";
   removeFileIfAny( out );
   var args = this.tool.args( this.state, outputBase, this.batch === true );
   delete this.batch;
   var gpuAt = -1;
   if ( this.state.gpu === true ) { gpuAt = args.length; args.push( "-gpu" ); args.push( "true" ); }

   if ( showLogs !== true ) step( "   " + this.command() + " " + stripArgs( args ) );
   var r = runProcess( exe, args, showLogs === true );
   if ( r.exitCode != 0 && gpuAt >= 0 )
   {
      // Drop both tokens of "-gpu true". Leaving the value behind would hand
      // GraXpert an extra positional argument, which it reads as the filename.
      var again = args.slice( 0, gpuAt ).concat( args.slice( gpuAt + 2 ) );
      warn( "The GPU run failed (exit code " + r.exitCode + "), retrying on the CPU." );
      removeFileIfAny( out );
      r = runProcess( exe, again, showLogs === true );
      args = again;
   }
   return { exitCode: r.exitCode, log: r.log, fits: out, args: args };
};

function stripArgs( args )
{
   return args.join( " " );
}

// ---------------------------------------------------------------------------
// Running a pipeline on one view
// ---------------------------------------------------------------------------

// Runs the commands over 'view' and puts the result back into it, as one undo
// step. The window keeps its identity and its history. Returns the windows of
// the background models that were kept, if any.
function runOnView( exe, commands, view, options )
{
   var opt = options === undefined || options === null ? {} : options;
   if ( view === null || view === undefined || view.isNull )
      throw new Error( "There is no active image." );
   if ( commands.length == 0 )
      throw new Error( "The pipeline is empty." );

   var work = makeWorkDir();
   try
   {
      var last = writeTiff( view, work + "/input.tif" );
      var models = [];
      for ( var c = 0; c < commands.length; ++c )
      {
         var cmd = commands[c];
         var r = cmd.execute( exe, last, work + "/step" + padLeft( c + 1, 2 ), opt.showLogs === true );
         if ( r.exitCode != 0 )
            throw new Error( cmd.describe() + " failed, GraXpert returned " + r.exitCode + tail( r.log, 20 ) );
         if ( !File.exists( r.fits ) )
            throw new Error( cmd.describe() + ": GraXpert wrote no result." );
         if ( cmd.state.saveBackground === true )
         {
            var bg = cmd.tool.backgroundFile( work, r.fits );
            if ( bg !== null ) models.push( bg );
         }
         last = r.fits;
      }
      // The last step of a single-image run fits the padded border back off and
   // copies the pixels; a folder run keeps what GraXpert wrote.
   copyFitsIntoWindow( last, view );
      var opened = [];
      for ( var m = 0; m < models.length; ++m )
      {
         try { opened.push( fitsToShownWindow( models[m] ) ); }
         catch ( e ) { warn( "The background model could not be opened: " + String( e.message || e ) ); }
      }
      return opened.length > 0 ? opened[0] : null;
   }
   finally
   {
      cleanWorkDir( work );
   }
}

// ===========================================================================
// Tool definitions
// ---------------------------------------------------------------------------
// One object per GraXpert command. Everything that differs between tools lives
// here: the state keys and their order, the UI controls, the command line
// arguments and the human readable description.
//
// This whole script was written against GraXpert 3.1.0rc2. Two findings from
// that build shape the code:
//   - -ai_version rejects "latest" and wants n.n.n or nothing at all;
//   - a 16 bit integer TIFF makes GraXpert hang forever with an empty log, so
//     the intermediate image is always 32 bit float.
// ===========================================================================

// State keys, in the order they are written to a pipeline file. for-in is
// avoided everywhere in this script because the enumeration order of an object
// is not something the runtime guarantees.
var STATE_KEYS = {
   "background-extraction" : [ "_command", "aiVersion", "correction", "smoothing", "saveBackground" ],
   "denoising"             : [ "_command", "aiVersion", "strength", "batchSize" ],
   "deconv"                : [ "_command", "aiVersion", "target", "strength", "psfSize", "batchSize" ]
};

// Every state key of every tool, so a state can be copied without for-in.
var STATE_KEY_LIST = [ "_command", "aiVersion", "correction", "smoothing", "saveBackground",
                       "strength", "batchSize", "target", "psfSize" ];

// Returns a copy of a state object: every value is a string, a number or a
// boolean, so a flat copy is enough to edit a state independently.
function cloneState( st )
{
   var out = {};
   if ( st === null || st === undefined ) return out;
   for ( var i = 0; i < STATE_KEY_LIST.length; ++i )
   {
      var k = STATE_KEY_LIST[i];
      if ( st[ k ] !== undefined ) out[ k ] = st[ k ];
   }
   return out;
}

// The value GraXpert gets for -ai_version. The build this script was written
// against (3.1.0rc2) rejects "latest" and wants a real version number or no
// option at all: an empty string means "let GraXpert pick".
function modelArgument( aiVersion )
{
   if ( aiVersion === undefined || aiVersion === null ) return "";
   var v = strip( aiVersion );
   return /^\d+(\.\d+)*$/.test( v ) ? v : "";
}

// The -ai_version pair for a GraXpert command line: nothing at all when the
// user left the model on "default", so the argument never reaches GraXpert
// with an empty version string.
function modelArgs( aiVersion )
{
   var v = modelArgument( aiVersion );
   return v.length > 0 ? [ "-ai_version", v ] : [];
}

// Readable number for the command line and for the pipeline lines.
function formatReal( value, digits )
{
   var v = Number( value );
   if ( isNaN( v ) ) v = 0;
   var f = Math.pow( 10, digits );
   return ( Math.round( v * f ) / f ).toFixed( digits );
}

var TOOLS = {};

// --------------------------------------------------------------------------
// Background extraction
// --------------------------------------------------------------------------
TOOLS[ "background-extraction" ] = {
   command : "background-extraction",
   id      : "bg",
   title   : "Background",
   heading : "Background extraction",
   caption : "Background extraction: removes the sky gradient and the light pollution, keeping the nebulosity.",
   optionHelp : "-correction Subtraction|Division -smoothing 0..1 -ai_version n.n.n -bg",
   tint    : 0xFF1E6F9F,
   keys    : STATE_KEYS[ "background-extraction" ],
   commands : [ "background-extraction" ],
   newState : function()
   {
      return { _command: "background-extraction", aiVersion: "", correction: "Subtraction",
               smoothing: 0.5, saveBackground: false };
   },
   args : function( st, output, batch )
   {
      var a = [ "-cli", "-cmd", st._command === undefined ? "background-extraction" : st._command,
                ].concat( modelArgs( st.aiVersion ) ).concat( [
                "-output", output,
                "-correction", st.correction,
                "-smoothing", formatReal( st.smoothing, 2 ) ] );
      if ( st.saveBackground === true ) a.push( "-bg" );
      return a;
   },
   summary : function( st )
   {
      return st.correction + ", smoothing " + formatReal( st.smoothing, 2 ) +
             ( st.saveBackground ? ", background kept" : "" );
   },
   // GraXpert writes the background model next to the result with a suffix of
   // its own choosing, so the model is the FITS file in that folder whose name
   // mentions "background".
   backgroundFile : function( workDir, resultFits )
   {
      var dir = parentDir( resultFits );
      var ff = new FileFind;
      var best = null;
      if ( ff.begin( dir + "/*.fits", false ) )
      {
         do
         {
            if ( !ff.isFile ) continue;
            if ( !/background/i.test( ff.name ) ) continue;
            best = dir + "/" + ff.name;
         }
         while ( ff.next() );
         ff.end();
      }
      return best;
   },
   controls : function( ui, st )
   {
      var rows = [];
      var corr = selectCombo( [ "Subtraction", "Division" ], st.correction == "Division" ? 1 : 0 );
      corr.toolTip = "Division suits gradient dominated linear data, subtraction is the general choice.";
      corr.onItemSelected = function( i ) { st.correction = i == 1 ? "Division" : "Subtraction"; ui.changed(); };
      rows.push( fieldRow( "Correction:", corr ) );

      var smooth = realEdit( st.smoothing, 0, 1, 2, 0.05 );
      smooth.toolTip = "Higher values smooth the model, lower values follow the sky more closely.";
      smooth.onValueUpdated = function( v ) { st.smoothing = v; ui.changed(); };
      rows.push( fieldRow( "Smoothing:", smooth ) );

      var model = selectCombo( [ "(GraXpert default)" ], 0 );
      fillModelCombo( model, "background-extraction", st );
      ui.model = model;
      rows.push( fieldRow( "AI model:", model ) );
      rows.push( modelNote() );

      var keep = new CheckBox( "Also keep the background model" );
      keep.toolTip = "Opens the background model GraXpert computes as a separate image.";
      keep.checked = st.saveBackground === true;
      keep.onCheck = function( b ) { st.saveBackground = b; ui.changed(); };
      rows.push( keep );
      return rows;
   }
};

// --------------------------------------------------------------------------
// Denoising
// --------------------------------------------------------------------------
TOOLS[ "denoising" ] = {
   command : "denoising",
   id      : "denoise",
   title   : "Denoise",
   heading : "Denoising",
   caption : "Denoising: removes the noise of the shot with an AI model.",
   optionHelp : "-strength 0..1 -ai_version n.n.n -batch_size 1..32",
   tint    : 0xFF4A7F3F,
   keys    : STATE_KEYS[ "denoising" ],
   commands : [ "denoising" ],
   newState : function()
   {
      return { _command: "denoising", aiVersion: "", strength: 0.5, batchSize: 4 };
   },
   args : function( st, output, batch )
   {
      var a = [ "-cli", "-cmd", st._command === undefined ? "denoising" : st._command,
                ].concat( modelArgs( st.aiVersion ) ).concat( [
                "-output", output,
                "-strength", formatReal( st.strength, 2 ) ] );
      if ( batch === true && st.batchSize > 1 ) { a.push( "-batch_size" ); a.push( String( st.batchSize ) ); }
      return a;
   },
   summary : function( st )
   {
      return "strength " + formatReal( st.strength, 2 );
   },
   controls : function( ui, st )
   {
      var rows = [];
      var strength = realEdit( st.strength, 0, 1, 2, 0.05 );
      strength.onValueUpdated = function( v ) { st.strength = v; ui.changed(); };
      rows.push( fieldRow( "Strength:", strength ) );

      var model = selectCombo( [ "(GraXpert default)" ], 0 );
      fillModelCombo( model, "denoising", st );
      ui.model = model;
      rows.push( fieldRow( "AI model:", model ) );
      rows.push( modelNote() );

      var batch = intEdit( st.batchSize, 1, 32 );
      batch.toolTip = "Images passed to the model at once. Only matters when the pipeline is run on a folder.";
      batch.onValueUpdated = function( v ) { st.batchSize = v; ui.changed(); };
      rows.push( fieldRow( "Batch size:", batch ) );
      return rows;
   }
};

// --------------------------------------------------------------------------
// Deconvolution: one panel, two commands (object or stellar)
// --------------------------------------------------------------------------
TOOLS[ "deconv" ] = {
   command : "deconv-obj",
   id      : "deconv",
   title   : "Deconv",
   heading : "Deconvolution",
   caption : "Deconvolution: sharpens the image, either the extended structures or the stars.",
   optionHelp : "-strength 0..1 -psfsize 0..1 -ai_version n.n.n -batch_size 1..32",
   tint    : 0xFF8A5A2B,
   keys    : STATE_KEYS[ "deconv" ],
   commands : [ "deconv-obj", "deconv-stellar" ],
   commandOf : function( st ) { return st.target == "stellar" ? "deconv-stellar" : "deconv-obj"; },
   // newState("stellar") gives the state of the stellar command.
   newState : function( target )
   {
      var st = { _command: "deconv-obj", aiVersion: "", target: "obj", strength: 0.5, psfSize: 0.3, batchSize: 4 };
      if ( String( target ) == "stellar" ) { st.target = "stellar"; st._command = "deconv-stellar"; }
      return st;
   },
   args : function( st, output, batch )
   {
      var a = [ "-cli", "-cmd", st._command === undefined ? TOOLS[ "deconv" ].commandOf( st ) : st._command,
                ].concat( modelArgs( st.aiVersion ) ).concat( [
                "-output", output,
                "-strength", formatReal( st.strength, 2 ),
                "-psfsize", formatReal( st.psfSize, 3 ) ] );
      if ( batch === true && st.batchSize > 1 ) { a.push( "-batch_size" ); a.push( String( st.batchSize ) ); }
      return a;
   },
   summary : function( st )
   {
      return ( st.target == "stellar" ? "stellar" : "object" ) + ", strength " +
             formatReal( st.strength, 2 ) + ", PSF " + formatReal( st.psfSize, 3 );
   },
   controls : function( ui, st )
   {
      var rows = [];
      var target = selectCombo( [ "Object", "Stellar" ], st.target == "stellar" ? 1 : 0 );
      target.toolTip = "Object works on the extended structures, stellar on the stars. Each command has its own AI models.";
      target.onItemSelected = function( i )
      {
         st.target = i == 1 ? "stellar" : "obj";
         st._command = TOOLS[ "deconv" ].commandOf( st );
         st.aiVersion = "";                  // the two commands have separate model folders
         ui.rebuild();                       // the AI model list depends on the target
      };
      rows.push( fieldRow( "Target:", target ) );

      var strength = realEdit( st.strength, 0, 1, 2, 0.05 );
      strength.onValueUpdated = function( v ) { st.strength = v; ui.changed(); };
      rows.push( fieldRow( "Strength:", strength ) );

      var psf = realEdit( st.psfSize, 0, 1, 3, 0.01 );
      psf.toolTip = "Point spread function size, as a fraction of the smallest image dimension.";
      psf.onValueUpdated = function( v ) { st.psfSize = v; ui.changed(); };
      rows.push( fieldRow( "PSF size:", psf ) );

      var model = selectCombo( [ "(GraXpert default)" ], 0 );
      fillModelCombo( model, TOOLS[ "deconv" ].commandOf( st ), st );
      ui.model = model;
      rows.push( fieldRow( "AI model:", model ) );
      rows.push( modelNote() );

      var batch = intEdit( st.batchSize, 1, 32 );
      batch.toolTip = "Images passed to the model at once. Only matters when the pipeline is run on a folder.";
      batch.onValueUpdated = function( v ) { st.batchSize = v; ui.changed(); };
      rows.push( fieldRow( "Batch size:", batch ) );
      return rows;
   }
};
// The tools, in the order their pages appear.
var TOOL_ORDER = [ "background-extraction", "denoising", "deconv" ];

// The tool that owns a GraXpert command name (deconv-obj and deconv-stellar share
// one tool, one panel and one set of state keys).
function toolOfCommand( cmd )
{
   cmd = String( cmd ).toLowerCase();
   for ( var i = 0; i < TOOL_ORDER.length; ++i )
      if ( TOOLS[ TOOL_ORDER[i] ].commands.indexOf( cmd ) >= 0 )
         return TOOLS[ TOOL_ORDER[i] ];
   return null;
}

// ---------------------------------------------------------------------------
// Pipeline lines
// ---------------------------------------------------------------------------

// One line of the pipeline: a GraXpert command name plus the parameter values
// it was created with, written the same way as a GraXpert command line:
//   background-extraction -ai_version 1.0.1 -correction Division -smoothing 0.30
// The values belong to the line, not to the panel, so the same tool can appear
// several times with different settings (denoise 0.3, then 0.8) and a folder run
// never mixes parameters between files.
function Line( text )
{
   var m = /^\s*([A-Za-z][A-Za-z0-9-]*)\s*([\s\S]*)$/.exec( String( text ) );
   this.command = m !== null ? m[1].toLowerCase() : "";
   this.tool    = toolOfCommand( this.command );
   this.values  = this.tool !== null
                ? cloneState( this.tool.newState( this.command == "deconv-stellar" ? "stellar" : "obj" ) )
                : {};
   if ( this.tool !== null ) this.values._command = this.command;
   if ( m === null ) return;

   var tokens = m[2].replace( /^\s+|\s+$/g, "" ).split( /\s+/ ), i = 0;
   while ( i < tokens.length )
   {
      var tok = tokens[i];
      if ( tok.length == 0 ) { ++i; continue; }
      if ( tok.charAt( 0 ) != "-" ) { ++i; continue; }
      var key = tok.substring( 1 ).toLowerCase();
      var value = true;
      if ( i + 1 < tokens.length && tokens[ i + 1 ].charAt( 0 ) != "-" )
      {
         value = tokens[ i + 1 ];
         i += 2;
      }
      else
         ++i;
      if ( this.tool === null ) continue;
      if ( key == "ai_version" || key == "model" )
         this.values.aiVersion = value === true ? "" : String( value );
      else if ( key == "correction" )
         this.values.correction = String( value ).charAt( 0 ).toLowerCase() == "d" ? "Division" : "Subtraction";
      else if ( key == "smoothing" )     this.values.smoothing = Number( value );
      else if ( key == "strength" )      this.values.strength = Number( value );
      else if ( key == "psfsize" || key == "psf" ) this.values.psfSize = Number( value );
      else if ( key == "batch_size" || key == "batch" ) this.values.batchSize = parseInt( value, 10 );
      else if ( key == "bg" )            this.values.saveBackground = value !== "false" && value !== "0";
      else if ( key == "target" )
         this.values.target = String( value ).toLowerCase().substring( 0, 3 ) == "ste" ? "stellar" : "obj";
   }
   if ( !isFinite( this.values.smoothing ) ) this.values.smoothing = 0.5;
   if ( !isFinite( this.values.strength ) ) this.values.strength = 0.5;
   if ( this.tool !== null && this.tool.command == "deconv" && !isFinite( this.values.psfSize ) )
      this.values.psfSize = 0.3;
   if ( this.values.batchSize !== undefined && !isFinite( this.values.batchSize ) )
      this.values.batchSize = 4;
}

// Kept in the pipeline and in a saved pipeline file: only the parameters that
// change something, so a step reads "background-extraction -correction Division".
Line.prototype.toString = function()
{
   if ( this.tool === null ) return this.command;
   var text = this.parameterText();
   return text.length > 0 ? this.command + " " + text : this.command;
};

// The first column of the pipeline list: "Denoising" or "Deconvolution, stellar".
Line.prototype.heading = function()
{
   if ( this.tool === null ) return "Unknown";
   if ( this.command == "deconv-stellar" ) return this.tool.heading + ", stellar";
   if ( this.command == "deconv-obj" )    return this.tool.heading + ", object";
   return this.tool.heading;
};

Line.prototype.describe = function()
{
   return this.tool === null ? ( "Unknown command: " + this.command )
                             : this.tool.heading + ": " + this.tool.summary( this.values );
};

Line.prototype.toCommand = function()
{
   return this.tool === null ? null : new Command( this.tool, cloneState( this.values ) );
};

// The parameters of a line, without the command name: what the pipeline column
// shows to the right of the tool title.
function backgroundKeptText() { return "background kept"; }

Line.prototype.parameterText = function()
{
   if ( this.tool === null ) return "";
   var defaults = this.tool.newState(
      this.command == "deconv-stellar" ? "stellar" : "obj" );
   var a = this.tool.args( this.values,  "", false );
   var d = this.tool.args( defaults,    "", false );
   var out = [];
   for ( var i = 0; i < a.length; ++i )
   {
      // The command name is the first column and the output path is chosen at
      // run time, so neither belongs to the parameter text.
      if ( a[i] == "-cmd" || a[i] == "-output" ) { i += 1; continue; }
      var isFlag = a[i].charAt( 0 ) == "-";
      var next   = i + 1 < a.length ? a[i + 1] : "";
      if ( isFlag && next == "" )
      {
         // An argument that is left empty ("-ai_version" "") means the default,
         // and the default is what the pipeline text leaves out.
         continue;
      }
      if ( isFlag && next.charAt( 0 ) != "-" )
      {
         // A parameter with a value: keep it only when it differs from the default.
         var dIdx = -1;
         for ( var k = 0; k < d.length; ++k ) if ( d[k] == a[i] ) { dIdx = k; break; }
         var dVal = dIdx >= 0 && dIdx + 1 < d.length ? d[dIdx + 1] : "";
         if ( next != dVal ) out.push( a[i] + " " + next );
         i += 1;
         continue;
      }
      // A flag the defaults do not have is a choice of this step: it is kept,
      // unless the tool already reports it as a changed value (for example
      // background extraction says "background kept" in what it describes).
      var inDefaults = false;
      for ( var m = 0; m < d.length; ++m ) if ( d[m] == a[i] ) { inDefaults = true; break; }
      if ( !inDefaults && this.describe().indexOf( backgroundKeptText() ) < 0 ) out.push( a[i] );
   }
   return out.join( " " );
};

// The text "Add to the pipeline" puts in the pipeline: the values of the tool
// panel that are on screen.
function lineFromState( tool, state )
{
   if ( tool === null || state === undefined || state === null ) return "";
   var st = cloneState( state );
   if ( st._command === undefined )
      st._command = tool.commandOf === undefined ? tool.command : tool.commandOf( st );
   return st._command + " " + tool.args( st, "" ).join( " " );
}

function lineFromCommandState( state )
{
   if ( state === undefined || state === null ) return "";
   var tool = toolOfCommand( state._command );
   return tool === null ? "" : lineFromState( tool, state );
}

// User interface building blocks
// ===========================================================================

// ---------------------------------------------------------------------------
// Logging while the dialog is open
// ---------------------------------------------------------------------------
// The Process Console of PixInsight sits behind the modal dialog, so messages go
// to the log box of the dialog while it exists. Warnings and errors are written
// to the Process Console as well, so nothing is lost when the dialog is closed.
var consoleSink = null;

function emit( text, important )
{
   if ( consoleSink !== null )
      try { consoleSink( text ); } catch ( e ) { }
   if ( important && consoleSink === null )
      try { console.writeln( "<end><cbr>" + text ); } catch ( e ) { }
}

function info( msg ) { emit( "<raw>" + String( msg ) + "</raw>", false ); }
function step( msg ) { emit( "<raw><b>" + String( msg ) + "</b></raw>", false ); }

function warn( msg )
{
   var text = "<raw><span style='color:#FF8A80'>" + String( msg ) + "</span></raw>";
   if ( consoleSink !== null )
   {
      emit( text, false );
      try { console.warningln( "<end><cbr>" + text ); } catch ( e ) { }
   }
   else
      try { console.warningln( "<end><cbr>" + text ); } catch ( e ) { }
}

// A read only, scrolling log.
function LogBox( parent )
{
   var group = new GroupBox( " Log " );
   group.sizer = new VerticalSizer;
   group.sizer.margin = 6;
   group.sizer.spacing = 4;

   var self = this;
   this.view = new TextBox( group );
   this.view.readOnly = true;
   this.view.disableScrolling = false;
   this.view.styleSheet = "font-family: monospace;";
   this.view.setMinHeight( 90 );
   group.sizer.add( this.view, 100 );
   group.visible = false;

   var buttons = new HorizontalSizer;
   buttons.spacing = 4;
   var clear = new PushButton( "Clear" );
   clear.onClick = function() { self.clear(); };
   var hide = new PushButton( "Hide" );
   hide.onClick = function() { group.visible = false; };
   buttons.addStretch();
   buttons.add( clear );
   buttons.add( hide );
   group.sizer.add( buttons );

   this.control = group;
   this.clear();
}

LogBox.prototype.append = function( text )
{
   var s = String( text ).replace( /<[^>]*>/g, "" ).replace( /\r/g, "" );
   if ( strip( s ).length == 0 ) return;
   var lines = s.split( "\n" );
   for ( var i = 0; i < lines.length; ++i )
   {
      if ( strip( lines[i] ).length == 0 ) continue;
      this.lines.push( lines[i] );
   }
   while ( this.lines.length > 500 ) this.lines.shift();
   this.view.text = this.lines.join( "\n" );
   this.view.scrollToEnd();
   this.control.visible = true;
};

LogBox.prototype.clear = function()
{
   this.lines = [];
   this.view.text = "";
};

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function widthOf( control, width )
{
   if ( width !== undefined && width !== null ) control.setMinWidth( width );
   return control;
}

function makeLabel( text, width )
{
   var label = new Label( text );
   label.textAlignment = TextAlignment.Left | TextAlignment.VertCenter;
   label.setMinWidth( width );
   return label;
}

// A label and a control on one line, the labels of a panel line up.
function fieldRow( labelText, control, width )
{
   var sizer = new HorizontalSizer;
   sizer.spacing = 6;
   sizer.add( makeLabel( labelText, width === undefined ? 96 : width ) );
   sizer.add( control, 100 );
   return sizer;
}

// A real number box with a fixed number of decimals and a wheel step.
function realEdit( value, low, high, precision, step )
{
   var e = new NumericEdit;
   e.setReal( true );
   e.setRange( low, high );
   e.setPrecision( precision );
   e.setValue( value );
   e.setMinWidth( 96 );
   if ( step !== undefined )
   {
      e.edit.wheelStep = step;
      e.edit.wheelAccel = 10;
   }
   return e;
}

// A whole number box.
function intEdit( value, low, high )
{
   var e = new NumericEdit;
   e.setReal( false );
   e.setRange( low, high );
   e.setPrecision( 0 );
   e.setValue( value );
   e.setMinWidth( 96 );
   e.edit.wheelStep = 1;
   return e;
}

// Drops every item of a combo box and fills it again. PixInsight has no
// clear() on ComboBox, so the old items go one by one.
function refillCombo( combo, items, index )
{
   while ( combo.numberOfItems > 0 ) combo.removeItem( 0 );
   for ( var i = 0; i < items.length; ++i ) combo.addItem( items[i] );
   if ( index !== undefined && index >= 0 && index < items.length ) combo.currentItem = index;
   return combo;
}

// A small helper used by tools that select a value out of a fixed list.
function selectCombo( items, index )
{
   var c = new ComboBox;
   refillCombo( c, items, index );
   c.setMinWidth( 180 );
   return c;
}

// The AI model of a step: "(GraXpert default)" plus the versions found in the
// GraXpert model folder. A version that is written in a pipeline file but not
// installed is still listed, so reopening a pipeline never drops it.
function fillModelCombo( combo, command, state )
{
   var items = [ "(GraXpert default)" ];
   var models = installedModels( defaultModelRoot(), command );
   for ( var i = 0; i < models.length; ++i ) items.push( models[i] );
   var index = 0;
   if ( state.aiVersion !== undefined && state.aiVersion !== null && state.aiVersion.length > 0 )
   {
      index = 1;
      for ( var j = 1; j < items.length; ++j )
         if ( items[j] == state.aiVersion ) { index = j; break; }
      if ( index == 1 && items[1] != state.aiVersion )
      {
         items.push( state.aiVersion + " (not installed)" );
         index = items.length - 1;
      }
   }
   refillCombo( combo, items, index );
   state.aiVersion = index == 0 ? "" : items[index].replace( " (not installed)", "" );
   combo.onItemSelected = function( i )
   {
      state.aiVersion = i == 0 ? "" : items[i].replace( " (not installed)", "" );
   };
   return combo;
}

// Puts the values of a pipeline line back into the controls of the tool.
function usePanelValues( ui, st, values )
{
   var copy = cloneState( values );
   for ( var i = 0; i < STATE_KEY_LIST.length; ++i )
   {
      var k = STATE_KEY_LIST[i];
      if ( copy[ k ] !== undefined ) st[ k ] = copy[ k ];
   }
   ui.state = st;
   ui.rebuild();
}

// The note under the AI model row.
function modelNote()
{
   var l = new Label( "<raw><span style='color:#808080'>A model that is not installed yet is downloaded by GraXpert on the first run.</span></raw>" );
   l.textAlignment = TextAlignment.Left | TextAlignment.WordWrap;
   return l;
}

// ===========================================================================
// ===========================================================================
// One page per tool: the values of the step, the pipeline of this tool, and the
// buttons that run either of them on the active image.
// ===========================================================================

function ToolPanel( tool, prefs, onRun, onRunPage )
{
   this.tool     = tool;
   this.state    = tool.newState();
   this.prefs    = prefs;
   this.onRun    = onRun;               // called with an array of Command
   this.onRunPage = onRunPage;          // called with (tool, array of Command)
   this.pipeline = new LinePipeline( tool );
   this.pipeline.onRunPage = onRunPage;

   var self = this;
   this.box = new Control;
   this.box.sizer = new VerticalSizer;
   this.box.sizer.margin = 8;
   this.box.sizer.spacing = 6;

   var caption = new Label( tool.caption );
   caption.textAlignment = TextAlignment.Left | TextAlignment.WordWrap;
   this.box.sizer.add( caption );

   var controls = new GroupBox( " Values of the step " );
   controls.sizer = new VerticalSizer;
   controls.sizer.margin = 8;
   controls.sizer.spacing = 4;
   this.controlsBox = controls;
   this.box.sizer.add( controls );

   // The objects the controls of the tool talk to.
   this.ui = {
      state   : this.state,
      rebuild : function() { self.buildControls(); },
      changed : function() { }
   };
   this.buildControls();

   var stepButtons = new HorizontalSizer;
   stepButtons.spacing = 6;
   this.runStepButton = new PushButton( "Run this step on the active image" );
   this.runStepButton.toolTip = "Runs the values above on the active image, leaving the pipeline alone.";
   this.runStepButton.onClick = function() { self.runOne(); };
   this.addButton = new PushButton( "Add to the pipeline" );
   this.addButton.toolTip = "Appends the values above to the pipeline of this tool.";
   this.addButton.onClick = function() { self.pipeline.add( lineFromState( self.tool, self.currentState() ) ); };
   stepButtons.add( this.runStepButton );
   stepButtons.add( this.addButton );
   stepButtons.addStretch();
   this.box.sizer.add( stepButtons );

   this.box.sizer.add( this.pipeline.box, 100 );

   this.runPipelineButton = new PushButton( "Run the pipeline on the active image" );
   this.runPipelineButton.toolTip = "Runs every step of the pipeline, top to bottom, on the active image.";
   this.runPipelineButton.onClick = function() { self.runPipeline(); };
   var bottom = new HorizontalSizer;
   bottom.spacing = 6;
   bottom.add( this.runPipelineButton );
   bottom.addStretch();
   this.box.sizer.add( bottom );

   // Names of the files a folder run writes out of this pipeline.
   this.naming = new FolderNaming( "", "_graxpert", "" );
}

ToolPanel.prototype.buildControls = function()
{
   // Empty the sizer first: Control has no way to remove a child, so the sizer
   // itself is replaced and the controls are built again from the state.
   this.controlsBox.sizer = new VerticalSizer;
   this.controlsBox.sizer.margin = 8;
   this.controlsBox.sizer.spacing = 4;
   var rows = this.tool.controls( this.ui, this.state );
   for ( var i = 0; i < rows.length; ++i ) this.controlsBox.sizer.add( rows[i] );
   this.box.ensureLayoutUpdated();
};

// The state the controls show, with the command name it maps to (the
// deconvolution panel covers the object and the stellar command).
ToolPanel.prototype.currentState = function()
{
   var st = cloneState( this.state );
   st._command = this.tool.commandOf === undefined ? this.tool.command : this.tool.commandOf( st );
   return st;
};

// Loads the values of a pipeline line back into the controls.
ToolPanel.prototype.useValues = function( values )
{
   usePanelValues( this.ui, this.state, values );
};

// The lines of the pipeline of this tool, as text.
ToolPanel.prototype.lines = function()
{
   return this.pipeline.texts();
};

ToolPanel.prototype.setLines = function( texts )
{
   this.pipeline.set( texts );
};

// The steps of the pipeline, ready to run.
ToolPanel.prototype.toCommands = function()
{
   return this.pipeline.commands();
};

ToolPanel.prototype.runOne = function()
{
   if ( this.onRun !== null ) this.onRun( [ new Command( this.tool, this.currentState() ) ] );
};

ToolPanel.prototype.runPipeline = function()
{
   var commands = this.pipeline.commands();
   if ( commands.length == 0 ) { warn( "The pipeline is empty: add a step to it first." ); return; }
   if ( this.onRun !== null ) this.onRun( commands );
};

// ---------------------------------------------------------------------------
// The pipeline of one tool: a list, and what can be done with a line
// ---------------------------------------------------------------------------

function LinePipeline( tool )
{
   this.tool     = tool;
   this.lines    = [];                  // [ Line ]
   this.selected = -1;

   var self = this;
   var group = new GroupBox( " " + tool.title + " pipeline " );
   group.sizer = new VerticalSizer;
   group.sizer.margin = 6;
   group.sizer.spacing = 4;

   var hint = new Label( "The steps run from top to bottom, each with the values it was added with. " +
                         "Double click a line to load its values into the controls above." );
   hint.textAlignment = TextAlignment.Left | TextAlignment.WordWrap;
   group.sizer.add( hint );

   this.listBox = new TreeBox;
   this.listBox.setMinWidth( 560 );
   this.listBox.setMinHeight( 150 );
   this.listBox.headerVisible = true;
   this.listBox.rootDecoration = false;
   this.listBox.alternateRowColor = true;
   this.listBox.numberOfColumns = 3;
   this.listBox.setHeaderText( 0, "#" );
   this.listBox.setHeaderText( 1, "Step" );
   this.listBox.setHeaderText( 2, "Values" );
   this.listBox.setHeaderAlignment( 0, TextAlignment.Center | TextAlignment.VertCenter );
   this.listBox.setHeaderAlignment( 1, TextAlignment.Left | TextAlignment.VertCenter );
   this.listBox.setHeaderAlignment( 2, TextAlignment.Left | TextAlignment.VertCenter );
   this.listBox.toolTip = "One line per step. Double click a line to load its values into the controls above.";
   this.listBox.onNodeSelectionUpdated = function()
   {
      var node = self.listBox.currentNode;
      self.selected = node === null ? -1 : self.listBox.childIndex( node );
   };
   this.listBox.onNodeDoubleClicked = function( node )
   {
      var i = self.listBox.childIndex( node );
      if ( i < 0 || i >= self.lines.length ) return;
      if ( self.onUse !== null ) self.onUse( self.lines[i].values );
   };
   group.sizer.add( this.listBox, 100 );

   var buttons = new HorizontalSizer;
   buttons.spacing = 4;
   var up = new PushButton( "Up" );
   up.toolTip = "Move the selected step up.";
   up.onClick = function() { self.move( -1 ); };
   var down = new PushButton( "Down" );
   down.toolTip = "Move the selected step down.";
   down.onClick = function() { self.move( 1 ); };
   var remove = new PushButton( "Remove" );
   remove.toolTip = "Remove the selected step.";
   remove.onClick = function() { self.removeSelected(); };
   var clear = new PushButton( "Clear" );
   clear.toolTip = "Empty the pipeline.";
   clear.onClick = function() { self.set( [] ); };
   buttons.add( up );
   buttons.add( down );
   buttons.add( remove );
   buttons.add( clear );
   buttons.addStretch();
   group.sizer.add( buttons );

   this.box = group;
   this.onUse = null;
   this.onChange = null;
   this.enableKeyboard();
}

LinePipeline.prototype.add = function( text )
{
   var line = new Line( text );
   if ( line.tool === null || line.tool.command != this.tool.command )
   {
      warn( "This step does not belong to the " + this.tool.title + " pipeline: " + text );
      return;
   }
   this.lines.push( line );
   this.selected = this.lines.length - 1;
   this.refresh();
};

LinePipeline.prototype.set = function( texts )
{
   this.lines = [];
   for ( var i = 0; i < texts.length; ++i )
   {
      var line = new Line( texts[i] );
      if ( line.tool !== null && line.tool.command == this.tool.command ) this.lines.push( line );
   }
   this.selected = this.lines.length > 0 ? 0 : -1;
   this.refresh();
};

LinePipeline.prototype.texts = function()
{
   var out = [];
   for ( var i = 0; i < this.lines.length; ++i ) out.push( this.lines[i].toString() );
   return out;
};

LinePipeline.prototype.commands = function()
{
   var out = [];
   for ( var i = 0; i < this.lines.length; ++i )
   {
      var cmd = this.lines[i].toCommand();
      if ( cmd !== null ) out.push( cmd );
   }
   return out;
};

LinePipeline.prototype.move = function( delta )
{
   var from = this.selected, to = from + delta;
   if ( from < 0 || from >= this.lines.length ) return;
   if ( to < 0 || to >= this.lines.length ) return;
   var item = this.lines.splice( from, 1 )[0];
   this.lines.splice( to, 0, item );
   this.selected = to;
   this.refresh();
};

LinePipeline.prototype.removeSelected = function()
{
   if ( this.selected < 0 || this.selected >= this.lines.length ) return;
   this.lines.splice( this.selected, 1 );
   this.selected = Math.min( this.selected, this.lines.length - 1 );
   this.refresh();
};

// Redraws the list from this.lines and keeps the selection on the same line.
LinePipeline.prototype.refresh = function()
{
   this.listBox.clear();
   for ( var i = 0; i < this.lines.length; ++i )
   {
      var line = this.lines[i];
      var node = new TreeBoxNode( this.listBox );
      node.setText( 0, String( i + 1 ) );
      node.setText( 1, line.heading() );
      node.setText( 2, line.parameterText() );
      node.toolTip = line.describe();
   }
   if ( this.selected >= 0 && this.selected < this.listBox.numberOfChildren )
   {
      var node = this.listBox.child( this.selected );
      this.listBox.currentNode = node;
      this.listBox.selectedNodes = [ node ];
   }
   if ( this.onChange !== null ) this.onChange( this );
};

// ===========================================================================
// The main dialog
// ===========================================================================

var working = false;                    // a GraXpert run is in progress

function GraXpertBridgeDialog( prefs )
{
   this.prefs  = prefs;
   this.sink   = null;
   this.panels = [];

   var self = this;
   var dlg = new Dialog;
   this.dialog = dlg;
   dlg.windowTitle = "GraXpert Bridge " + VERSION;
   dlg.userResizable = true;
   dlg.setMinWidth( 900 );
   dlg.setMinHeight( 640 );
   dlg.sizer = new VerticalSizer;
   dlg.sizer.margin = 8;
   dlg.sizer.spacing = 6;

   // ----- Which GraXpert -----------------------------------------------
   var top = new GroupBox( " GraXpert " );
   top.sizer = new VerticalSizer;
   top.sizer.margin = 6;
   top.sizer.spacing = 4;

   this.exeEdit = new Edit;
   this.exeEdit.text = prefs.exe;
   this.exeEdit.setMinWidth( 420 );
   this.exeEdit.toolTip = "The GraXpert executable. Leave it empty to search the usual install folders.";
   var browse = new PushButton( "..." );
   browse.setMinWidth( 32 );
   browse.toolTip = "Choose the GraXpert executable.";
   browse.onClick = function() { self.chooseExe(); };
   this.exeEdit.onTextUpdated = function() { self.refreshVersion(); };

   var exeRow = new HorizontalSizer;
   exeRow.spacing = 6;
   exeRow.add( this.exeEdit, 100 );
   exeRow.add( browse );
   top.sizer.add( fieldRow( "Executable:", exeRow, 84 ) );

   this.versionLabel = new Label( "" );
   this.versionLabel.textAlignment = TextAlignment.Left | TextAlignment.VertCenter;
   var check = new PushButton( "Check" );
   check.setMinWidth( 64 );
   check.toolTip = "Runs GraXpert with -v and shows the version it reports.";
   check.onClick = function() { self.refreshVersion(); };
   var versionRow = new HorizontalSizer;
   versionRow.spacing = 6;
   versionRow.add( this.versionLabel, 100 );
   versionRow.add( check );
   top.sizer.add( fieldRow( "Version:", versionRow, 84 ) );

   var options = new HorizontalSizer;
   options.spacing = 6;
   this.showLogs = new CheckBox( "Show what GraXpert prints in the log" );
   this.showLogs.checked = prefs.showLogs;
   this.showLogs.toolTip = "Worth turning on the first time: a model that is not installed is downloaded during the first run, and the download is only visible in that log.";
   this.gpu = new CheckBox( "Use the GPU (a failed run is retried on the CPU)" );
   this.gpu.checked = prefs.gpu;
   options.add( this.showLogs );
   options.addSpacing( 16 );
   options.add( this.gpu );
   options.addStretch();
   top.sizer.add( options );
   dlg.sizer.add( top );

   // ----- One page per tool -----------------------------------------------
   this.tabs = new TabBox;
   this.tabs.setMinHeight( 420 );
   for ( var i = 0; i < TOOL_ORDER.length; ++i )
   {
      var tool  = TOOLS[ TOOL_ORDER[i] ];
      var panel = new ToolPanel( tool, prefs,
         function( commands ) { self.runCommands( commands ); },
         function( owner, commands ) { self.runCommands( commands, owner ); } );
      var p = panel;
      panel.pipeline.onUse = function( values ) { p.useValues( values ); };
      this.panels.push( panel );
      this.tabs.addPage( panel.box, tool.title );
   }
   dlg.sizer.add( this.tabs, 100 );

   // ----- What to do next -------------------------------------------------
   var buttons = new HorizontalSizer;
   buttons.spacing = 6;
   var save = new PushButton( "Save pipeline..." );
   save.toolTip = "Writes the pipelines of all tools to a text file.";
   save.onClick = function() { self.savePipelines(); };
   var load = new PushButton( "Load pipeline..." );
   load.toolTip = "Reads pipelines written by Save pipeline.";
   load.onClick = function() { self.loadPipelines(); };
   var folder = new PushButton( "Run on a folder..." );
   folder.toolTip = "Runs the pipeline of this page on every image of a folder.";
   folder.onClick = function() { self.runOnFolder(); };
   this.runFolderButton = folder;
   var close = new PushButton( "Close" );
   close.setMinWidth( 90 );
   close.onClick = function() { dlg.done( StdDialogCode.Ok ); };
   buttons.add( save );
   buttons.add( load );
   buttons.addStretch();
   buttons.add( folder );
   buttons.addSpacing( 12 );
   buttons.add( close );
   dlg.sizer.add( buttons );
   this.closeButton = close;

   // ----- Log -------------------------------------------------------------
   this.log = new LogBox( dlg );
   dlg.sizer.add( this.log.control );

   this.sink = function( text ) { self.log.append( text ); };
   dlg.onExecute = function()
   {
      consoleSink = self.sink;
      self.loadPipelinesFromPrefs();
      self.refreshVersion();
   };
   dlg.onReturn = function( retVal )
   {
      consoleSink = null;
      try { self.prefs.save( self.settings() ); } catch ( e ) { }
   };
   dlg.onClose = function() { return !working; };
}

// Runs the dialog and saves the settings on the way out.
GraXpertBridgeDialog.prototype.execute = function()
{
   var code = this.dialog.execute();
   consoleSink = null;
   try { this.prefs.save( this.settings() ); } catch ( e ) { }
   return code;
};

GraXpertBridgeDialog.prototype.settings = function()
{
   var pipelines = {};
   for ( var i = 0; i < this.panels.length; ++i )
      pipelines[ this.panels[i].tool.command ] = this.panels[i].pipeline.texts();
   return {
      exe      : strip( this.exeEdit.text ),
      showLogs : this.showLogs.checked,
      gpu      : this.gpu.checked,
      pipelines: pipelines
   };
};

GraXpertBridgeDialog.prototype.loadPipelinesFromPrefs = function()
{
   var pipelines = this.prefs.pipelines === undefined ? {} : this.prefs.pipelines;
   for ( var i = 0; i < this.panels.length; ++i )
   {
      var key = this.panels[i].tool.command;
      if ( pipelines[ key ] !== undefined )
         this.panels[i].pipeline.set( pipelines[ key ] );
   }
};

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

GraXpertBridgeDialog.prototype.pagePanel = function()
{
   var i = this.tabs.currentPageIndex;
   if ( i < 0 || i >= this.panels.length ) i = 0;
   return this.panels[i];
};

GraXpertBridgeDialog.prototype.chooseExe = function()
{
   var d = new OpenFileDialog;
   d.caption = "Choose the GraXpert executable";
   d.filters = [ "Executables (*.exe)", "*" ];
   if ( !d.execute() ) return;
   this.exeEdit.text = d.fileName;
};

// The executable to use: the one in the field when it exists, otherwise the
// first one found on the usual install folders.
GraXpertBridgeDialog.prototype.exe = function()
{
   var exe = findExe( strip( this.exeEdit.text ) );
   if ( exe === null )
      throw new Error( "GraXpert was not found. Use the ... button next to the path to point this script at GraXpert.exe." );
   return exe;
};

// Asks GraXpert for its version and shows the answer next to the path.
GraXpertBridgeDialog.prototype.refreshVersion = function()
{
   var exe = findExe( strip( this.exeEdit.text ) );
   if ( exe === null )
   {
      this.versionLabel.text = "<not found, use the ... button>";
      this.versionLabel.styleSheet = "color: #FF6B6B;";
      return;
   }
   var v = null;
   try { v = exeVersion( exe, false ); } catch ( e ) { v = null; }
   if ( v === null )
   {
      this.versionLabel.text = "<no answer from " + exe + ">";
      this.versionLabel.styleSheet = "color: #FF6B6B;";
      return;
   }
   var ok = compareVersions( v.version, MIN_CLI_VERSION ) >= 0;
   this.versionLabel.text = versionLabel( v ) +
      ( ok ? "" : "  <too old: " + MIN_CLI_VERSION + " or newer is needed>" );
   this.versionLabel.styleSheet = ok ? "color: #7CD97C;" : "color: #FF6B6B;";
   if ( strip( this.exeEdit.text ).length == 0 )
      this.exeEdit.text = exe;
};

// Runs commands on the active image. Refuses when another run is going, so a
// half finished GraXpert process is never stacked behind another one.
GraXpertBridgeDialog.prototype.runCommands = function( commands, page )
{
   if ( working ) { warn( "A run is already in progress." ); return; }
   var window = ImageWindow.activeWindow;
   if ( window === null || window.isNull || window.mainView.isNull )
   {
      warn( "There is no active image." );
      return;
   }
   var self = this;
   this.progressRun( "GraXpert Bridge", function()
   {
      var exe = self.exe();
      var v = ensureExe( exe, false );
      for ( var i = 0; i < commands.length; ++i ) commands[i].state.gpu = self.gpu.checked;
      info( "GraXpert " + v.version + " on " + window.mainView.fullId );
      if ( page !== undefined && page !== self.pagePanel() )
         info( "Running a step of the " + page.tool.title + " page." );
      var started = Date.now();
      var background = runOnView( exe, commands, window.mainView, { showLogs: self.showLogs.checked } );
      info( "Done in " + formatSeconds( ( Date.now() - started ) / 1000 ) + "." );
      if ( background !== null ) info( "The background model was opened as a new image." );
   } );
};

// Runs the pipeline of the page in front on the images of a folder.
GraXpertBridgeDialog.prototype.runOnFolder = function()
{
   if ( working ) { warn( "A run is already in progress." ); return; }
   var panel = this.pagePanel();
   var commands = panel.pipeline.commands();
   if ( commands.length == 0 )
   {
      warn( "The " + panel.tool.title + " pipeline is empty: add a step to it first." );
      return;
   }

   var input = new GetDirectoryDialog;
   input.caption = "Folder with the images to process";
   if ( !input.execute() ) return;
   var inputDir = normalSlash( input.directory );

   var output = new GetDirectoryDialog;
   output.caption = "Where the results go (Cancel keeps them in the folder above)";
   output.initialPath = inputDir;
   var outputDir = inputDir;
   if ( output.execute() ) outputDir = normalSlash( output.directory );

   var job = null;
   try { job = new FolderJob( inputDir, panel.naming, outputDir ); }
   catch ( e ) { warn( String( e.message ) ); return; }

   var plan = null;
   try { plan = job.plan(); }
   catch ( e ) { warn( String( e.message ) ); return; }
   if ( plan.items.length == 0 )
   {
      warn( "No image that GraXpert can read in " + inputDir + "." );
      return;
   }

   info( "" + plan.items.length + " image" + ( plan.items.length == 1 ? "" : "s" ) + " from " + inputDir );
   for ( var i = 0; i < commands.length; ++i ) step( "   " + commands[i].describe() );
   info( "Results go to " + outputDir );

   var self = this;
   this.progressRun( "GraXpert Bridge: " + plan.items.length + " images", function()
   {
      var exe = self.exe();
      ensureExe( exe, false );
      for ( var k = 0; k < commands.length; ++k ) commands[k].state.gpu = self.gpu.checked;
      var result = plan.run( exe, commands, { showLogs: self.showLogs.checked, keepSourceOpen: false } );
      info( "" + result.done + " done, " + result.failed + " failed" +
            ( result.stopped ? ", stopped early" : "" ) + "." );
      for ( var f = 0; f < result.failures.length; ++f )
         warn( result.failures[f].name + ": " + result.failures[f].message );
   } );
};

// Runs 'work' while the pointer shows progress. PixInsight keeps processing its
// events during the run, so Abort still works and the window stays responsive.
GraXpertBridgeDialog.prototype.progressRun = function( title, work )
{
   working = true;
   console.abortEnabled = true;
   try { CoreApplication.showSplash( "<end><cbr><br><b>" + title + "</b><br>GraXpert is working, Abort stops it." ); }
   catch ( e ) { }
   try
   {
      work();
   }
   catch ( e )
   {
      if ( e instanceof UserAbortError ) warn( "Aborted." );
      else warn( "Error: " + String( e.message || e ) );
   }
   finally
   {
      console.abortEnabled = false;
      working = false;
      try { CoreApplication.hideSplash(); } catch ( e ) { }
   }
};

// Writes the pipelines of every tool to a text file.
GraXpertBridgeDialog.prototype.savePipelines = function()
{
   var d = new SaveFileDialog;
   d.caption = "Save the pipelines";
   d.filters = [ "GraXpert Bridge pipeline (*.gxpipe)", "*" ];
   d.fileName = "graxpert-bridge.gxpipe";
   if ( !d.execute() ) return;

   var lines = [ "# GraXpert Bridge " + VERSION + " pipelines" ];
   for ( var i = 0; i < this.panels.length; ++i )
   {
      var panel = this.panels[i];
      var texts = panel.pipeline.texts();
      if ( texts.length == 0 ) continue;
      lines.push( "" );
      lines.push( "# " + panel.tool.command );
      for ( var j = 0; j < texts.length; ++j ) lines.push( texts[j] );
   }
   var f = new File;
   if ( !f.createFileForWriting( d.fileName ) ) { warn( "Cannot write " + d.fileName ); return; }
   try { f.outText( lines.join( "\n" ) ); } finally { f.close(); }
   info( "Pipelines saved: " + d.fileName );
};

// Reads what savePipelines wrote.
GraXpertBridgeDialog.prototype.loadPipelines = function()
{
   var d = new OpenFileDialog;
   d.caption = "Load pipelines";
   d.filters = [ "GraXpert Bridge pipeline (*.gxpipe)", "*" ];
   if ( !d.execute() ) return;

   var f = new File;
   if ( !f.openFileForReading( d.fileName ) ) { warn( "Cannot read " + d.fileName ); return; }
   var content = "";
   try { content = f.read( File.Utf8String ); } finally { f.close(); }

   var byTool = {};
   for ( var i = 0; i < this.panels.length; ++i ) byTool[ this.panels[i].tool.command ] = [];
   var current = null, count = 0;
   var texts = content.replace( /\r/g, "" ).split( "\n" );
   for ( var n = 0; n < texts.length; ++n )
   {
      var line = strip( texts[n] );
      if ( line.length == 0 ) continue;
      if ( line.charAt( 0 ) == "#" )
      {
         var name = strip( line.substring( 1 ) ).toLowerCase();
         current = null;
         for ( var k = 0; k < TOOL_ORDER.length; ++k )
            if ( TOOL_ORDER[k] == name ) current = TOOL_ORDER[k];
         continue;
      }
      var m = /^\s*([A-Za-z][A-Za-z0-9-]*)/.exec( line );
      if ( m === null ) continue;
      var tool = toolOfCommand( m[1].toLowerCase() );
      if ( tool === null ) continue;
      byTool[ tool.command ].push( line );
      count += 1;
   }
   for ( var p = 0; p < this.panels.length; ++p )
      this.panels[p].pipeline.set( byTool[ this.panels[p].tool.command ] );
   info( "Loaded " + count + " step" + ( count == 1 ? "" : "s" ) + " from " + File.extractName( d.fileName ) );
};

// ---------------------------------------------------------------------------
// A menu for the pipeline: apply the values of a step to the panel, run it,
// or leave only the values in the panel.
// ---------------------------------------------------------------------------

// The list gets the keys the GUI gives it: Enter uses a step, Delete removes
// it, and a right click, or a click into the list, opens the menu of the step.
LinePipeline.prototype.enableKeyboard = function()
{
   var self = this;
   this.listBox.onKeyPress = function( key, modifiers )
   {
      if ( key == 0x01000000 + 0x04 || key == 0x01000004 )      // Return / Enter
      {
         if ( self.useSelected() ) return false;
      }
      else if ( key == 0x01000007 && self.selected >= 0 )       // Delete
      {
         self.removeSelected();
         return false;
      }
      return true;
   };
   this.listBox.onMouseRelease = function( x, y, button, buttons, modifiers )
   {
      if ( self.selected >= 0 ) self.popup();
      return true;
   };
};

LinePipeline.prototype.popup = function()
{
   if ( this.selected < 0 || this.selected >= this.lines.length ) return false;
   var ln = this.lines[ this.selected ];
   var self = this;
   var menu = new PopupMenu;
   menu.addItem( "Apply these values to the panel", function() { self.useSelected(); } );
   menu.addItem( "Add these values again", function() { self.add( ln.toString() ); } );
   menu.addSeparator();
   menu.addItem( "Run only this step on the active image",
                  function() { if ( self.onRunPage !== null ) self.onRunPage( self.tool, [ ln.toCommand() ] ); } );
   menu.addSeparator();
   menu.addItem( "Remove", function() { self.removeSelected(); } );
   return menu.show();
};

LinePipeline.prototype.useSelected = function()
{
   if ( this.selected >= 0 && this.selected < this.lines.length )
   {
      var ln = this.lines[ this.selected ];
      if ( this.onUse !== null ) this.onUse( ln.values );
      return true;
   }
   return false;
};

// The second way to turn a step into a running command: put the values of a
// line into the panel of its tool and press the button of that panel. For a
// line of another tool the dialog switches to the page of that tool.
GraXpertBridgeDialog.prototype.useStepOfOtherTool = function( command, values )
{
   for ( var i = 0; i < this.panels.length; ++i )
   {
      var panel = this.panels[i];
      if ( panel.tool.command === command )
      {
         this.tabs.currentPageIndex = i;
         panel.useValues( values );
         return true;
      }
   }
   return false;
};

// ---------------------------------------------------------------------------

function formatSeconds( s )
{
   if ( s < 60 ) return formatReal( s, 1 ) + " s";
   var m = Math.floor( s / 60 );
   s = s - m * 60;
   return m + " min " + formatReal( s, 0 ) + " s";
}

// ===========================================================================
// ===========================================================================
// The settings of the script and the way it starts
// ---------------------------------------------------------------------------

var PREFS_KEY = PREFIX + "/settings";

// Everything the dialog and the command line share: which GraXpert, how it
// runs, and what the pipelines of the tools are.
function Preferences()
{
   var raw = settingValue( "settings", "" );
   var data = null;
   if ( typeof raw === "string" && raw.length > 0 )
   {
      try { data = JSON.parse( raw ); } catch ( e ) { data = null; }
   }
   var d = data === null || typeof data !== "object" ? {} : data;
   this.exe       = typeof d.exe === "string" ? d.exe : "";
   this.showLogs  = d.showLogs === true;
   this.gpu       = d.gpu !== false;
   this.pipelines = d.pipelines !== null && typeof d.pipelines === "object" && d.pipelines !== undefined ? d.pipelines : {};
}

Preferences.prototype.save = function( settings )
{
   writeSetting( "settings", JSON.stringify( settings ) );
};

// ---------------------------------------------------------------------------
// Pipelines typed on a command line
// ---------------------------------------------------------------------------
// "background-extraction -correction Division -smoothing 0.3,denoising -strength 0.6"
// One comma separated list: each step starts with the name of a tool, the rest
// of the step are the usual GraXpert options of that tool.

function splitFlow( list )
{
   var out = [];
   if ( typeof list !== "string" || strip( list ).length == 0 ) return out;
   var parts = list.split( "," );
   for ( var i = 0; i < parts.length; ++i )
   {
      var t = strip( parts[i] );
      if ( t.length > 0 ) out.push( t );
   }
   return out;
}

function commandsOfFlow( list )
{
   var texts = splitFlow( list );
   var commands = [];
   for ( var i = 0; i < texts.length; ++i )
   {
      var ln = new Line( texts[i] );
      if ( ln.tool === null )
         throw new Error( "Unknown step '" + texts[i] + "'. Use one of: " + CMD_ORDER.join( ", " ) + "." );
      commands.push( ln.toCommand() );
   }
   return commands;
}

// Parses what follows the script name: -key value, -key=value or --key=value.
// The result also keeps what was not understood, so a typo is reported instead
// of starting an unwanted run.
function toolArguments()
{
   var raw = "";
   try { raw = String( Engine.arguments ); } catch ( e ) { raw = ""; }
   var args = { flow: "", input: "", output: "", CLI: [], unknown: [] };
   var tokens = splitArguments( raw );
   for ( var i = 0; i < tokens.length; ++i )
   {
      var t = tokens[i];
      if ( t.length == 0 ) continue;
      if ( t.charAt( 0 ) != "-" )
      {
         args.CLI.push( t );
         continue;
      }
      var key = t.replace( /^-+/, "" ).toLowerCase();
      var value = null;
      var eq = key.indexOf( "=" );
      if ( eq >= 0 )
      {
         value = unquote( key.substring( eq + 1 ) );
         key = key.substring( 0, eq );
      }
      if ( key == "help" || key == "h" ) { args.help = true; continue; }
      if ( value === null )
      {
         var next = i + 1 < tokens.length ? tokens[i + 1] : "";
         if ( keysNeedingValue( key ) && strip( next ).length > 0 && next.charAt( 0 ) != "-" )
         {
            value = unquote( next );
            i += 1;
         }
      }
      switch ( key )
      {
      case "flow":
      case "pipeline":
         args.flow = value === null ? "" : value;
         break;
      case "input":
      case "i":
      case "in":
      case "src":
         args.input = value === null ? "" : value;
         break;
      case "output":
      case "o":
      case "out":
      case "dst":
         args.output = value === null ? "" : value;
         break;
      case "suffix":
         args.suffix = value === null ? "_graxpert" : value;
         break;
      case "prefix":
         args.prefix = value === null ? "" : value;
         break;
      case "extension":
         args.extension = value === null ? "" : value;
         break;
      case "gpu":
         args.gpu = value === null ? true : !/^(false|no|0|off)$/i.test( value );
         break;
      case "cpu":
         args.gpu = false;
         break;
      case "verbose":
      case "v":
         args.verbose = true;
         break;
      default:
         args.unknown.push( t );
         break;
      }
   }
   return args;
}

// PixInsight hands the script one string, and a pipeline may hold spaces, so a
// quoted part always stays in one token.
function splitArguments( text )
{
   var tokens = [];
   var current = "";
   var quote = "";
   for ( var i = 0; i < text.length; ++i )
   {
      var c = text.charAt( i );
      if ( quote.length > 0 )
      {
         if ( c == quote ) quote = "";
         else current += c;
         continue;
      }
      if ( c == '"' || c == "'" )
      {
         quote = c;
         continue;
      }
      if ( /\s/.test( c ) )
      {
         if ( current.length > 0 ) tokens.push( current );
         current = "";
         continue;
      }
      current += c;
   }
   if ( current.length > 0 ) tokens.push( current );
   return tokens;
}

function unquote( value )
{
   var s = strip( value );
   if ( s.length >= 2 )
   {
      var a = s.charAt( 0 );
      var b = s.charAt( s.length - 1 );
      if ( ( a == '"' && b == '"' ) || ( a == "'" && b == "'" ) )
         return s.substring( 1, s.length - 1 );
   }
   return s;
}

function keysNeedingValue( key )
{
   return key == "flow" || key == "pipeline" || key == "input" || key == "i" || key == "in" ||
          key == "src" || key == "output" || key == "o" || key == "out" || key == "dst" ||
          key == "suffix" || key == "prefix" || key == "extension" || key == "gpu";
}

function flowHelp()
{
   console.writeln( "" );
   console.writeln( "<b>GraXpert Bridge " + VERSION + " - your GraXpert, inside PixInsight</b>" );
   console.writeln( "" );
   console.writeln( "Without arguments the window of the script opens." );
   console.writeln( "" );
   console.writeln( "<b>Running on a folder from a script or a headless session:</b>" );
   console.writeln( "   -i=FOLDER        folder with the images to process" );
   console.writeln( "   -o=FOLDER        where the results go (default: into -i)" );
   console.writeln( "   -flow=STEPS      the pipeline, see the steps below" );
   console.writeln( "   -suffix=TEXT     name ending of a result (default _graxpert)" );
   console.writeln( "   -prefix=TEXT     name start of a result (default: none)" );
   console.writeln( "   -extension=EXTE  file type of a result (default: the type of the source image)" );
   console.writeln( "   -gpu=false       do the work on the CPU" );
   console.writeln( "   -verbose         show what GraXpert prints" );
   console.writeln( "" );
   console.writeln( "<b>Steps of a pipeline, comma separated:</b>" );
   for ( var i = 0; i < TOOL_ORDER.length; ++i )
   {
      var tool = TOOLS[ TOOL_ORDER[i] ];
      var names = tool.commands !== undefined ? tool.commands : [ tool.command ];
      console.writeln( "   " + names.join( " | " ) + "   " + tool.caption );
      console.writeln( "      " + tool.optionHelp );
   }
   console.writeln( "" );
   console.writeln( "<b>Example:</b>" );
   console.writeln( "   -i=\"D:/lights\" -flow=\"background-extraction -correction Division,denoising -strength 0.6\"" );
   console.writeln( "" );
}

// Runs the command line of the script. Returns the exit code to use.
function runCommandLine( args, prefs, exe )
{
   var commands = [];
   try { commands = commandsOfFlow( args.flow ); }
   catch ( e ) { console.warningln( "** GraXpert Bridge: " + String( e.message ) ); return 1; }
   if ( commands.length == 0 )
   {
      console.warningln( "** GraXpert Bridge: -flow needs at least one step. Use -help to see them." );
      return 1;
   }

   var naming = new FolderNaming( args.prefix === undefined ? "" : args.prefix,
                                  args.suffix === undefined ? "_graxpert" : args.suffix,
                                  args.extension === undefined ? "" : args.extension );
   var job = null;
   try { job = new FolderJob( args.input, naming, strip( args.output || "" ) ); }
   catch ( e ) { console.warningln( "** GraXpert Bridge: " + String( e.message ) ); return 1; }

   var plan = null;
   try { plan = job.plan(); }
   catch ( e ) { console.warningln( "** GraXpert Bridge: " + String( e.message ) ); return 1; }
   if ( plan.items.length == 0 )
   {
      console.warningln( "** GraXpert Bridge: no image that GraXpert can read in " + args.input + "." );
      return 1;
   }

   var v = null;
   try { v = ensureExe( exe, args.verbose === true ); }
   catch ( e ) { console.warningln( "** GraXpert Bridge: " + String( e.message ) ); return 1; }
   console.writeln( "GraXpert " + v.version + " on " + plan.items.length + " image" +
                    ( plan.items.length == 1 ? "" : "s" ) );
   for ( var c = 0; c < commands.length; ++c )
   {
      commands[c].state.gpu = prefs.gpu;
      console.writeln( "   " + commands[c].describe() );
   }

   var result = null;
   try
   {
      result = plan.run( exe, commands, { showLogs: args.verbose === true, showResults: false } );
   }
   catch ( e )
   {
      if ( e instanceof UserAbortError ) { console.writeln( "Aborted." ); return 1; }
      console.warningln( "** GraXpert Bridge: " + String( e.message || e ) );
      return 1;
   }
   console.writeln( result.done + " done, " + result.failed + " failed" +
                    ( result.stopped ? ", stopped early" : "" ) + "." );
   return result.failed == 0 ? 0 : 1;
}

// Starts a window run of a pipeline: the dialog stays open, stays on the page
// the run belongs to, and refuses to close until GraXpert is done.
function runFromDialog( prefs, exe, pageIndex, commands )
{
   var dlg = new GraXpertBridgeDialog( prefs );
   dlg.tabs.currentPageIndex = pageIndex;
   dlg.dialog.onExecute = function()
   {
      consoleSink = dlg.sink;
      dlg.loadPipelinesFromPrefs();
      dlg.refreshVersion();
      dlg.progressRun( "GraXpert Bridge", function()
      {
         var onPage = dlg.panels[ pageIndex ];
         dlg.runCommands( commands, onPage );
      } );
   };
   return dlg.execute();
}

// ---------------------------------------------------------------------------

function main()
{
   var args  = toolArguments();
   var prefs = new Preferences();

   if ( args.help === true ) { flowHelp(); return; }
   if ( args.unknown.length > 0 )
   {
      console.warningln( "** GraXpert Bridge: unknown argument " + args.unknown.join( " " ) + ". Use -help." );
      return;
   }
   if ( typeof args.gpu === "boolean" ) prefs.gpu = args.gpu;

   var folderMode = strip( args.input ).length > 0;

   // A folder given on the command line always runs, with or without a window.
   if ( folderMode || strip( args.flow ).length > 0 )
   {
      if ( !folderMode )
      {
         console.warningln( "** GraXpert Bridge: -flow also needs -i=FOLDER. Use -help." );
         return;
      }
      var exe = findExe( prefs.exe );
      if ( exe === null )
      {
         console.warningln( "** GraXpert Bridge: GraXpert was not found. Choose it once in the window of the script." );
         return;
      }
      runCommandLine( args, prefs, exe );
      return;
   }

   // Interactive: the window of the script.
   var window = ImageWindow.activeWindow;
   new GraXpertBridgeDialog( prefs ).execute();
   if ( window !== null && !window.isNull && !window.mainView.isNull )
      window.mainView.window.currentView = window.mainView;
}

main();