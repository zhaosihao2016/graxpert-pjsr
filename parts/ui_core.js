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