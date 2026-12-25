class SseEvent {
  const SseEvent({required this.type, required this.data, this.id});

  final String? id;
  final String type;
  final Map<String, dynamic> data;
}
