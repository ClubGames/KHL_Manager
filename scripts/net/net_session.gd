extends Node

## NetSession autoload singleton: native cross-platform LAN & Direct-IP multiplayer
## using ENetMultiplayerPeer + PacketPeerUDP LAN broadcast discovery (works between Windows & Android!).

signal rooms_changed(rooms: Array)
signal peer_status_changed(status_text: String, connected_flag: bool)
signal remote_input_received(input_pkt: Dictionary)
signal remote_snapshot_received(snap: PackedFloat32Array, events: Array)

const DISCOVERY_PORT: int = 47855
const DEFAULT_GAME_PORT: int = 47856

var is_host: bool = false
var is_online: bool = false
var room_title: String = "Матч ХЛ по локальной сети"
var host_team_id: String = ""
var client_team_id: String = ""
var discovered_rooms: Dictionary = {} # ip -> {title, port, hostTeam, seenAt}

var _peer: ENetMultiplayerPeer
var _udp_broadcaster: PacketPeerUDP
var _udp_listener: PacketPeerUDP
var _broadcast_timer: float = 0.0
var _scanning: bool = false


func start_lan_scan() -> void:
	stop_lan_scan()
	_udp_listener = PacketPeerUDP.new()
	if _udp_listener.bind(DISCOVERY_PORT) == OK:
		_scanning = true


func stop_lan_scan() -> void:
	_scanning = false
	if _udp_listener:
		_udp_listener.close()
		_udp_listener = null


func host_match(p_title: String, p_team_id: String, port: int = DEFAULT_GAME_PORT) -> String:
	close_session()
	_peer = ENetMultiplayerPeer.new()
	var err: int = _peer.create_server(port, 2)
	if err != OK:
		_peer = null
		return "Не удалось открыть порт %d (код %d)" % [port, err]

	multiplayer.multiplayer_peer = _peer
	multiplayer.peer_connected.connect(_on_peer_connected)
	multiplayer.peer_disconnected.connect(_on_peer_disconnected)

	is_host = true
	is_online = true
	room_title = p_title
	host_team_id = p_team_id

	_udp_broadcaster = PacketPeerUDP.new()
	_udp_broadcaster.set_broadcast_enabled(true)
	_udp_broadcaster.set_dest_address("255.255.255.255", DISCOVERY_PORT)

	peer_status_changed.emit("Ожидание соперника в локальной сети (порт %d)…" % port, false)
	return ""


func join_match(address: String, port: int = DEFAULT_GAME_PORT, p_team_id: String = "") -> String:
	close_session()
	_peer = ENetMultiplayerPeer.new()
	var err: int = _peer.create_client(address.strip_edges(), port)
	if err != OK:
		_peer = null
		return "Ошибка подключения к %s:%d" % [address, port]

	multiplayer.multiplayer_peer = _peer
	multiplayer.connected_to_server.connect(_on_connected_to_server)
	multiplayer.connection_failed.connect(_on_connection_failed)
	multiplayer.server_disconnected.connect(_on_server_disconnected)

	is_host = false
	is_online = true
	client_team_id = p_team_id
	peer_status_changed.emit("Подключение к %s:%d…" % [address, port], false)
	return ""


func close_session() -> void:
	stop_lan_scan()
	if _udp_broadcaster:
		_udp_broadcaster.close()
		_udp_broadcaster = null
	if _peer:
		_peer.close()
		_peer = null
	multiplayer.multiplayer_peer = null
	is_online = false
	is_host = false


func _process(delta: float) -> void:
	if is_online and is_host and _udp_broadcaster:
		_broadcast_timer += delta
		if _broadcast_timer >= 1.0:
			_broadcast_timer = 0.0
			var msg := JSON.stringify({
				"magic": "KHL4_LAN",
				"title": room_title,
				"port": DEFAULT_GAME_PORT,
				"hostTeam": host_team_id,
			})
			_udp_broadcaster.put_packet(msg.to_utf8_buffer())

	if _scanning and _udp_listener:
		var updated: bool = false
		while _udp_listener.get_available_packet_count() > 0:
			var pkt: PackedByteArray = _udp_listener.get_packet()
			var ip: String = _udp_listener.get_packet_ip()
			var parsed: Variant = JSON.parse_string(pkt.get_string_from_utf8())
			if typeof(parsed) == TYPE_DICTIONARY and str((parsed as Dictionary).get("magic", "")) == "KHL4_LAN":
				var d: Dictionary = parsed
				discovered_rooms[ip] = {
					"ip": ip,
					"title": str(d.get("title", "LAN Матч")),
					"port": int(d.get("port", DEFAULT_GAME_PORT)),
					"hostTeam": str(d.get("hostTeam", "")),
					"seenAt": Time.get_ticks_msec(),
				}
				updated = true
		if updated:
			rooms_changed.emit(discovered_rooms.values())


func send_client_input(pkt: Dictionary) -> void:
	if is_online and not is_host and multiplayer.has_multiplayer_peer():
		_rpc_receive_input.rpc_id(1, pkt)


func broadcast_host_snapshot(snap: PackedFloat32Array, events: Array) -> void:
	if is_online and is_host and multiplayer.has_multiplayer_peer():
		_rpc_receive_snapshot.rpc(snap, events)


@rpc("any_peer", "unreliable_ordered")
func _rpc_receive_input(pkt: Dictionary) -> void:
	if is_host:
		remote_input_received.emit(pkt)


@rpc("authority", "unreliable_ordered")
func _rpc_receive_snapshot(snap: PackedFloat32Array, events: Array) -> void:
	if not is_host:
		remote_snapshot_received.emit(snap, events)


func _on_peer_connected(_id: int) -> void:
	peer_status_changed.emit("Соперник подключился! Готово к вбрасыванию.", true)


func _on_peer_disconnected(_id: int) -> void:
	peer_status_changed.emit("Соперник отключился.", false)


func _on_connected_to_server() -> void:
	peer_status_changed.emit("Соединение установлено! Ожидание старта хоста.", true)


func _on_connection_failed() -> void:
	peer_status_changed.emit("Не удалось подключиться к серверу.", false)


func _on_server_disconnected() -> void:
	peer_status_changed.emit("Хост завершил сессию.", false)
