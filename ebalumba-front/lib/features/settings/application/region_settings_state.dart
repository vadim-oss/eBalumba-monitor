import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';

export 'package:ebalumba_front/features/location/domain/region_locator.dart'
    show RegionPermissionState;
export 'package:ebalumba_front/features/location/domain/travel_service_control.dart'
    show TravelServiceState;

enum RegionDetectionMethod { manual, detectOnRequest }

class RegionSettingsState {
  const RegionSettingsState({
    required this.loading,
    this.busy = false,
    this.detecting = false,
    this.message,
    this.states = const [],
    this.communities = const [],
    this.savedStateId,
    this.savedCommunityId,
    this.savedLocationMode = LocationMode.manual,
    this.stateId,
    this.communityId,
    this.detectionMethod = RegionDetectionMethod.manual,
    this.desiredFollow = false,
    this.permission = RegionPermissionState.unknown,
    this.serviceState = TravelServiceState.stopped,
    this.foundLabel,
    this.travelLastUpdate,
  });

  final bool loading;
  final bool busy;
  final bool detecting;

  /// Latest one-shot message for the screen (error, warning or info).
  final SettingsMessage? message;
  final List<AdminRegion> states;
  final List<AdminRegion> communities;
  final String? savedStateId;
  final String? savedCommunityId;
  final LocationMode savedLocationMode;
  final String? stateId;
  final String? communityId;
  final RegionDetectionMethod detectionMethod;
  final bool desiredFollow;
  final RegionPermissionState permission;
  final TravelServiceState serviceState;
  final String? foundLabel;

  /// Time of the last travel-mode location fix (no coordinate is kept).
  final DateTime? travelLastUpdate;

  LocationMode get locationMode {
    if (desiredFollow) {
      return LocationMode.followLocation;
    }
    if (detectionMethod == RegionDetectionMethod.detectOnRequest) {
      return LocationMode.detectOnRequest;
    }
    return LocationMode.manual;
  }

  bool get dirty =>
      stateId != savedStateId ||
      communityId != savedCommunityId ||
      locationMode != savedLocationMode;

  bool get canSave =>
      !loading && !busy && !detecting && dirty && stateId != null;

  RegionSettingsState copyWith({
    bool? loading,
    bool? busy,
    bool? detecting,
    SettingsMessage? message,
    List<AdminRegion>? states,
    List<AdminRegion>? communities,
    String? savedStateId,
    String? savedCommunityId,
    bool clearSavedCommunity = false,
    LocationMode? savedLocationMode,
    String? stateId,
    bool clearState = false,
    String? communityId,
    bool clearCommunity = false,
    RegionDetectionMethod? detectionMethod,
    bool? desiredFollow,
    RegionPermissionState? permission,
    TravelServiceState? serviceState,
    String? foundLabel,
    bool clearFound = false,
    DateTime? travelLastUpdate,
  }) {
    return RegionSettingsState(
      loading: loading ?? this.loading,
      busy: busy ?? this.busy,
      detecting: detecting ?? this.detecting,
      message: message ?? this.message,
      states: states ?? this.states,
      communities: communities ?? this.communities,
      savedStateId: savedStateId ?? this.savedStateId,
      savedCommunityId: clearSavedCommunity
          ? null
          : savedCommunityId ?? this.savedCommunityId,
      savedLocationMode: savedLocationMode ?? this.savedLocationMode,
      stateId: clearState ? null : stateId ?? this.stateId,
      communityId: clearCommunity ? null : communityId ?? this.communityId,
      detectionMethod: detectionMethod ?? this.detectionMethod,
      desiredFollow: desiredFollow ?? this.desiredFollow,
      permission: permission ?? this.permission,
      serviceState: serviceState ?? this.serviceState,
      foundLabel: clearFound ? null : foundLabel ?? this.foundLabel,
      travelLastUpdate: travelLastUpdate ?? this.travelLastUpdate,
    );
  }
}
