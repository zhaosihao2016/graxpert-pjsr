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