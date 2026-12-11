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