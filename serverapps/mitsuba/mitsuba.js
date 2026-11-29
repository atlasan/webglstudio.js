var fs = require('fs');
var spawn = require('child_process').spawn;
var http = require('http');
var https = require('https');
var crypto = require('crypto');
//var download = require('download');

var Mitsuba = {

	last_id: 0,
	clients: [],
	clients_by_id: {},

	temp_folder: "temp",
	valid_extensions: {"jpg":true,"png":true,"obj":true,"serialized":true},

	//hosts the server is allowed to download resources from (besides the host of the editor that connected), comma separated
	download_hosts: ( process.env.MITSUBA_DOWNLOAD_HOSTS || "" ).split(",").map( function(v){ return v.trim().toLowerCase(); } ).filter( Boolean ),

	//only plain file names inside the client folder: no paths, no "..", no hidden files
	isSafeFilename: function( filename )
	{
		return typeof(filename) == "string" && filename.length < 256 && /^[A-Za-z0-9_\-][A-Za-z0-9_.\-]*$/.test( filename ) && filename.indexOf("..") == -1;
	},

	//relative path made only of safe names, e.g. "user/textures/wood.png" (resources keep their folder so the scene XML can find them)
	isSafeRelativePath: function( path )
	{
		if( typeof(path) != "string" || !path.length || path.length > 1024 )
			return false;
		var parts = path.split("/");
		for(var i = 0; i < parts.length; ++i)
			if( !this.isSafeFilename( parts[i] ) )
				return false;
		return true;
	},

	start: function()
	{
		//create temp folder
		if (!fs.existsSync( this.temp_folder )){
			fs.mkdirSync( this.temp_folder );
			if (!fs.existsSync( this.temp_folder )){
				console.log("Error: cannot create temp folder. Check privileges");
			}
		}
	},

	onClientJoin: function( connection, origin )
	{
		var client = new Client( connection, this.last_id, origin );
		this.last_id++;
		this.clients.push( client );
		this.clients_by_id[ client.id ] = client;
		return client;
	},

	onClientLeave: function( client )
	{
		client.onLeave();
		var index = this.clients.indexOf( client );
		if(index == -1)
			return;
		this.clients.splice( index, 1 );
		delete this.clients_by_id[ client.id ];
	},

	onRequest: function ( request, response )
	{
		//do not expose client IPs, only the number of clients
		response.setHeader("Content-Type","application/json");
		response.end( JSON.stringify( {
			server: "mitsuba",
			num_clients: this.clients.length
		})); //send a response
	}
};

function Client( connection, id, origin )
{
	this.connection = connection;
	this.id = id;
	this.origin = origin || "";
	this.ip = connection.remoteAddress;
	//every client gets its own folder so clients cannot read or overwrite each other's files
	this.folder = Mitsuba.temp_folder + "/" + "user_" + id + "_" + crypto.randomBytes(8).toString("hex");
	this.status = "waiting";
	this.mitsuba_process = null;
	this.all_processes = [];
	this.disconnected = false;
	this.render_timer = null;

	this.current_bin = null;
	this._files_pending = 0;

	this.scene = null;

	if (!fs.existsSync( this.folder )){
		fs.mkdirSync( this.folder );
		if (!fs.existsSync( this.folder )){
			console.log("Error: cannot create user folder. Check privileges");
		}
	}

	this.send({ action:"info", folder: this.folder });
}

//for JSON messages
Client.prototype.onMessage = function( msg )
{
	if(this.disconnected)
		return;
	var that = this;
	if(msg.action == "scene")
	{
		this.writeFile( "scene.xml", msg.xml );
		this.scene = msg.xml;
		this.log("scene received" );
	}
	else if(msg.action == "rename")
	{
		if( !Mitsuba.isSafeFilename( msg.filename ) )
			return this.error("invalid filename");
		fs.rename( this.folder + "/file.bin", this.folder + "/" + msg.filename, function(err){
			if(err)
				that.error("rename failed");
		});
		this.log("file renamed to: " + msg.filename );
	}
	else if(msg.action == "renderFrame")
	{
		if(msg.xml)
		{
			this.writeFile( "scene.xml", msg.xml );
			this.scene = msg.xml;
		}
		this.log("starting render..." );
		this.startRender();
	}
	else if(msg.action == "startbin")
	{
		if( !Mitsuba.isSafeFilename( msg.filename ) ) //safety
			return this.error("invalid filename");
		this.log("starting bin file for: " + msg.filename );
		var fullpath = this.folder + '/' + msg.filename;
		if( this.current_bin && this.current_bin.stream )
		{
			this.current_bin.stream.end();
			this._files_pending -= 1;
		}
		this._files_pending += 1;
		this.current_bin = {
			basename: msg.filename,
			stream: fs.createWriteStream( fullpath )
		};
		this.current_bin.stream.on("error", function(){
			if(!that.disconnected)
				that.error("cannot write file: " + msg.filename );
		});
	}
	else if(msg.action == "endbin")
	{
		if( !this.current_bin || !this.current_bin.stream )
			return;
	
		this.log("ending bin file for: " + this.current_bin.basename );
		var basename = 	this.current_bin.basename;
		var stream = this.current_bin.stream;
		stream.once("close", function(){
			that._files_pending -= 1;
			if(that.disconnected || !stream.writableFinished)
				return;
			if( msg.size && stream.bytesWritten != msg.size )
				that.error("Size mismatch for: " + basename );
			if(msg.unzip)
				that.unzipFile( basename );
		});
		stream.end();
		this.current_bin = null;
	}
	else if(msg.action == "download")
	{
		if( typeof(msg.url) != "string" || typeof(msg.full_url) != "string" )
			return this.error("invalid download request");
		this.downloadURL( msg.url, msg.full_url );
	}
}

Client.prototype.writeFile = function( filename, data )
{
	if( !Mitsuba.isSafeFilename( filename ) ) //safety
	{
		console.log("dangerous filename:", filename );
		return;
	}
	if( typeof(data) != "string" )
	{
		this.error("invalid file content");
		return;
	}

	var that = this;
	this._files_pending += 1;
	var final_filename = this.folder + "/" + filename;
	var wstream = fs.createWriteStream( final_filename );
	wstream.on("error", function(){
		if(!that.disconnected)
			that.error("cannot write file: " + filename );
	});
	wstream.once("close", function(){ that._files_pending -= 1; });
	wstream.end( data );
}

Client.prototype.runProcess = function( command, args, on_close )
{
	var that = this;
	var child = spawn( command, args, { cwd: this.folder } );
	var process_error;
	this.all_processes.push( child );

	child.stdout.on("data", function(data){ if(!that.disconnected) that.log("stdout: " + data); });
	child.stderr.on("data", function(data){ if(!that.disconnected) that.log("stderr: " + data); });
	child.on("error", function(err){ process_error = err; });
	child.once("close", function(code, signal){
		that.all_processes.splice( that.all_processes.indexOf(child), 1 );
		if(that.disconnected)
		{
			if(!that.all_processes.length)
				that.removeFolder();
			return;
		}
		var result = process_error ? process_error.code : (signal || code);
		that.log(command + " process finished: " + result);
		on_close( result );
	});
	return child;
}

Client.prototype.unzipFile = function( filename, on_complete )
{
	var that = this;
	// Info-ZIP strips absolute paths and parent directories by default.
	this.runProcess( "unzip", [ "-o", filename ], function(result){
		if(result !== 0)
			that.error("unzip failed: " + result);
		if(on_complete)
			on_complete();
	});
}

Client.prototype.onBinary = function( data )
{
	if( !this.current_bin || !this.current_bin.stream )
		return;
	this.current_bin.stream.write( data );
	//console.log("bin data received:",data.length);
}

Client.prototype.send = function( data )
{
	if( this.disconnected || !this.connection || !this.connection.connected )
		return;
	if( data.constructor === Object )
		this.connection.send( JSON.stringify( data ) );
	else if( data.constructor === ArrayBuffer )
	{
		var buffer = Buffer.from( data );
		this.connection.sendBytes( buffer );
	}
}

Client.prototype.log = function(msg)
{
	var args = Array.prototype.slice.call(arguments);
	var d = args.join(",");
	//if( d.indexOf("\r") == -1 ) //avoid filling the console
		console.log( this.ip,":",d );
	this.send({ action:"log", content: d });
}

Client.prototype.error = function(msg)
{
	var args = Array.prototype.slice.call(arguments);
	var d = args.join(",");
	//if( d.indexOf("\r") == -1 ) //avoid filling the console
		console.error( this.ip,":",d );
	this.send({ action:"error", content: d });
}

Client.prototype.getFileExtension = function( filename )
{
	var index = filename.lastIndexOf(".");
	if(index == -1)
		return "";
	return filename.substr(index+1).toLowerCase();
}

Client.prototype.downloadURL = function( filename, url, on_complete )
{
	var that = this;
	var ext = this.getFileExtension( filename );
	if( !Mitsuba.valid_extensions[ ext ] || !Mitsuba.isSafeRelativePath( filename ) )
	{
		this.log("invalid filename");
		return false;
	}

	//avoid SSRF: only http(s) and only from the editor host or the configured hosts
	var url_info = null;
	try
	{
		url_info = new URL( url );
	}
	catch (err)
	{
		this.error("invalid url");
		return false;
	}
	if( url_info.protocol != "http:" && url_info.protocol != "https:" )
	{
		this.error("only http/https downloads are allowed");
		return false;
	}
	var origin_host = "";
	try { origin_host = new URL( this.origin ).host.toLowerCase(); } catch (err) {}
	var host = url_info.host.toLowerCase();
	if( host != origin_host && Mitsuba.download_hosts.indexOf( host ) == -1 )
	{
		this.error("download host not allowed: " + host );
		return false;
	}

	var fullname = this.folder + "/" + filename;

	if ( fs.existsSync( fullname ) )
		return false; //already downloaded

	this.log( "Downloading remote file: " + filename );

	//node stuff
	this._files_pending += 1;
	var done = false;
	function finish( ok )
	{
		if(done)
			return;
		done = true;
		that._files_pending -= 1;
		if(ok && !that.disconnected)
		{
			that.log( "File downloaded: " + filename );
			if(on_complete)
				on_complete();
		}
	}

	var request = ( url_info.protocol == "https:" ? https : http ).get( url_info, function(response) {
		if(that.disconnected)
		{
			response.destroy();
			finish(false);
			return;
		}
		if(response.statusCode != 200)
		{
			response.resume();
			that.log("File not found: " + filename);
			finish(false);
			return;
		}
		var folder = fullname.substr( 0, fullname.lastIndexOf("/") );
		try
		{
			fs.mkdirSync( folder, { recursive: true } );
		}
		catch (err)
		{
			response.resume();
			that.error("cannot create folder for: " + filename );
			finish(false);
			return;
		}
		var file = fs.createWriteStream( fullname );
		response.pipe(file);
		file.on("finish", function(){ finish(true); });
		file.on("error", function(e){ that.error("cannot write file: " + filename ); finish(false); });
	});

	request.setTimeout( 60000, function(){ request.destroy( new Error("timeout") ); });

	request.on('error', (e) => {
		that.error('problem with request: ' + e.message );
		finish(false);
	});

	return true;
}

Client.prototype.startRender = function()
{
	if(this.disconnected)
		return;
	clearTimeout(this.render_timer);
	this.render_timer = null;
	var that = this;

	//call mitsuba
	if( this._files_pending > 0 )
	{
		this.log("Files pending... waiting");
		this.render_timer = setTimeout( this.startRender.bind(this), 2000 );
		return;
	}
	this.log("Files ready.");
	this.log("Launching render process...");
	this.launchMitsuba( inner_complete, inner_on_error );

	function inner_complete()
	{
		that.send({ action: "frame_ready", url: that.folder + "/scene.png" });
	}

	function inner_on_error(code)
	{
		that.send({ action: "error_mitsuba", code: code });
	}
}

Client.prototype.launchMitsuba = function( on_complete, on_error )
{
	if( this.mitsuba_process )
		this.mitsuba_process.kill();

	var that = this;
	var child = this.mitsuba_process = this.runProcess( "mitsuba", [ "scene.xml", "-o", "scene.exr" ], inner_render_done );

	function inner_render_done(result)
	{
		if(that.mitsuba_process !== child)
			return;
		if(result !== 0)
		{
			inner_done(result);
			return;
		}
		child = that.mitsuba_process = that.runProcess( "mtsutil", [ "tonemap", "scene.exr" ], inner_done );
	}

	function inner_done(result)
	{
		if(that.mitsuba_process !== child)
			return;
		that.mitsuba_process = null;
		if(result === 0)
		{
			if(on_complete)
				on_complete();
		}
		else if(on_error)
			on_error(result);
	}
}

Client.prototype.onLeave = function()
{
	if(this.disconnected)
		return;
	this.disconnected = true;
	clearTimeout(this.render_timer);
	this.render_timer = null;
	console.log( "user leaving: " + this.ip );

	if( this.current_bin && this.current_bin.stream )
		this.current_bin.stream.destroy();
	this.current_bin = null;
	this.mitsuba_process = null;

	// Wait for children to close before removing their working directory.
	for(var i = 0; i < this.all_processes.length; ++i)
		this.all_processes[i].kill();
	if(!this.all_processes.length)
		this.removeFolder();
}

Client.prototype.removeFolder = function()
{
	try
	{
		deleteFolderRecursive( this.folder );
	}
	catch (err)
	{
		console.error("Error deleting folder:", err );
	}
}

Client.prototype.toJSON = function()
{
	return {
		id: this.id,
		ip: this.ip,
		status: this.status
	};
}

module.exports = Mitsuba;


var deleteFolderRecursive = function(path) {
  if (fs.existsSync(path)) {
    fs.readdirSync(path).forEach(function(file, index){
      var curPath = path + "/" + file;
      if (fs.lstatSync(curPath).isDirectory()) { // recurse
        deleteFolderRecursive(curPath);
      } else { // delete file
        fs.unlinkSync(curPath);
      }
    });
    fs.rmdirSync(path);
  }
};