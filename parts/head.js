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