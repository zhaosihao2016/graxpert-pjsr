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