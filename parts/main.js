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