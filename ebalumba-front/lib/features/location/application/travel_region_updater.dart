import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/local_territory_resolver.dart';
import 'package:ebalumba_front/features/location/domain/travel_location_policy.dart';

/// Region ids currently saved for the installation.
class TravelRegionIds {
  const TravelRegionIds({this.stateId, this.communityId});

  final String? stateId;
  final String? communityId;
}

/// Result of one travel fix, used for the persistent notification.
class TravelFixOutcome {
  const TravelFixOutcome({required this.published, this.territory});

  static const ignored = TravelFixOutcome(published: false);

  final bool published;

  /// Territory the fix fell into; null when the fix was ignored or outside
  /// the known geometry.
  final ResolvedTerritory? territory;
}

/// Travel-mode logic behind the Android foreground service.
///
/// A fix is resolved to region ids on device, the coordinate is dropped right
/// after, and the backend gets an update only when [decideTravelUpdate]
/// confirms a new territory. The region catalogues are loaded once per
/// [catalogTtl] and reused for every fix in between.
class TravelRegionUpdater {
  TravelRegionUpdater({
    required this.loadStates,
    required this.loadCommunities,
    required this.readSaved,
    required this.publishFollow,
    required this.saveManual,
    required this.saveLastUpdate,
    this.resolver = const LocalTerritoryResolver(),
    this.policyFor = TravelLocationPolicy.forPrecision,
    DateTime Function()? now,
    this.maxRecentFixes = 10,
    this.catalogTtl = const Duration(hours: 6),
  }) : _now = now ?? DateTime.now;

  final Future<List<AdminRegion>> Function() loadStates;
  final Future<List<AdminRegion>> Function(String stateId) loadCommunities;
  final Future<TravelRegionIds> Function() readSaved;

  /// Saves the region with `FOLLOW_LOCATION` (backend and local store).
  final Future<void> Function(String stateId, String? communityId)
  publishFollow;

  /// Saves the current region with `MANUAL` after the user stopped travel mode.
  final Future<void> Function(String stateId, String? communityId) saveManual;
  final Future<void> Function(DateTime at) saveLastUpdate;
  final LocalTerritoryResolver resolver;

  /// Thresholds for the granted precision; tests inject faster ones.
  final TravelLocationPolicy Function({required bool precise}) policyFor;
  final int maxRecentFixes;

  /// How long loaded state and community catalogues serve fixes before they
  /// are loaded again.
  final Duration catalogTtl;
  final DateTime Function() _now;

  _CachedCatalog? _states;
  final _communities = <String, _CachedCatalog>{};
  final _recent = <TravelFix>[];
  TravelRegionIds? _last;
  DateTime? _lastSentAt;

  Future<TravelFixOutcome> onFix({
    required double latitude,
    required double longitude,
    required double accuracyMeters,
    required bool precise,
  }) async {
    final policy = policyFor(precise: precise);
    if (accuracyMeters > policy.maxAccuracyMeters) {
      return TravelFixOutcome.ignored;
    }
    final at = _now();
    final territory = await resolver.resolve(
      latitude: latitude,
      longitude: longitude,
      states: await _cachedStates(at),
      communitiesOf: (stateId) => _cachedCommunities(stateId, at),
    );
    await saveLastUpdate(at);
    if (territory == null) {
      return TravelFixOutcome.ignored;
    }
    _recent.add(
      TravelFix(
        accuracyMeters: accuracyMeters,
        stateId: territory.stateId,
        communityId: territory.communityId,
        at: at,
      ),
    );
    if (_recent.length > maxRecentFixes) {
      _recent.removeRange(0, _recent.length - maxRecentFixes);
    }
    final last = _last ??= await readSaved();
    final decision = decideTravelUpdate(
      recent: _recent,
      lastStateId: last.stateId,
      lastCommunityId: last.communityId,
      lastSentAt: _lastSentAt,
      now: at,
      policy: policy,
    );
    final stateId = decision.stateId;
    if (!decision.publish || stateId == null) {
      return TravelFixOutcome(published: false, territory: territory);
    }
    await publishFollow(stateId, decision.communityId);
    _last = TravelRegionIds(
      stateId: stateId,
      communityId: decision.communityId,
    );
    _lastSentAt = at;
    return TravelFixOutcome(published: true, territory: territory);
  }

  Future<List<AdminRegion>> _cachedStates(DateTime at) async {
    final cached = _states;
    if (cached != null && cached.freshAt(at, catalogTtl)) {
      return cached.regions;
    }
    final regions = await loadStates();
    _states = _CachedCatalog(regions, at);
    return regions;
  }

  Future<List<AdminRegion>> _cachedCommunities(
    String stateId,
    DateTime at,
  ) async {
    final cached = _communities[stateId];
    if (cached != null && cached.freshAt(at, catalogTtl)) {
      return cached.regions;
    }
    final regions = await loadCommunities(stateId);
    _communities[stateId] = _CachedCatalog(regions, at);
    return regions;
  }

  /// Called for the notification's Stop action.
  Future<void> stopByUser() async {
    final saved = await readSaved();
    final stateId = saved.stateId;
    if (stateId == null) {
      logAppError('travel', 'stop without a saved region');
      return;
    }
    await saveManual(stateId, saved.communityId);
  }
}

class _CachedCatalog {
  const _CachedCatalog(this.regions, this.loadedAt);

  final List<AdminRegion> regions;
  final DateTime loadedAt;

  bool freshAt(DateTime at, Duration ttl) => at.difference(loadedAt) < ttl;
}

/// Notification text for the last resolved territory.
String travelNotificationLabel(
  AppLocalizations l10n,
  ResolvedTerritory territory,
  DateTime at,
) {
  final time = formatEventTime(at, now: at, seconds: false);
  final community = territory.communityName;
  final place = community == null
      ? territory.stateName
      : l10n.territoryCommunity(territory.stateName, community);
  return l10n.travelNotificationStatus(time, place);
}
