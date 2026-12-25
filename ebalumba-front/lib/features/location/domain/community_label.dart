/// How a community is shown to the user. A centre settlement with its own
/// name comes first and the community name follows in brackets
/// ("Centre (Community)"); a centre that carries the community's name
/// ("Harbour" for the community "Harbour") and a community without a known centre show the
/// community name alone, so no name is repeated.
String communityLabel({required String community, String? center}) {
  final centerName = center?.trim() ?? '';
  if (centerName.isEmpty || _sameName(centerName, community)) {
    return community;
  }
  return '$centerName ($community)';
}

bool _sameName(String a, String b) =>
    a.trim().toLowerCase() == b.trim().toLowerCase();
