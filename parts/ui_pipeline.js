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
