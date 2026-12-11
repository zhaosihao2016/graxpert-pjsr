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