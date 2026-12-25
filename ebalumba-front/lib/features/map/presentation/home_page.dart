import 'dart:async';

import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/application/map_layout_controller.dart';
import 'package:ebalumba_front/features/map/presentation/home_title_icons.dart';
import 'package:ebalumba_front/features/map/presentation/imprecise_threat_overlay.dart';
import 'package:ebalumba_front/features/map/presentation/map_fallback.dart';
import 'package:ebalumba_front/features/map/presentation/region_map.dart';
import 'package:ebalumba_front/features/map/presentation/resizable_map_panel.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/settings/application/hazard_notification_setting.dart';
import 'package:ebalumba_front/features/settings/presentation/settings_page.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_relevance.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_state.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_panel.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class HomePage extends ConsumerStatefulWidget {
  const HomePage({super.key});

  static const route = '/home';

  @override
  ConsumerState<HomePage> createState() => _HomePageState();
}

/// How long after a first Back press a second one closes the app.
const homeExitBackWindow = Duration(seconds: 2);

class _HomePageState extends ConsumerState<HomePage> {
  /// Started by a Back press and running for [homeExitBackWindow]; a Back
  /// press while it runs closes the app.
  Timer? _exitWindow;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      unawaited(ref.read(hazardNotificationSettingProvider.notifier).prepare());
      // Each step runs even when the one before it failed.
      await _startupStep(
        'notification_preferences',
        () => ref.read(notificationPreferencesProvider.notifier).reload(),
      );
      await _startupStep(
        'map_layout',
        () => ref.read(mapLayoutProvider.notifier).load(),
      );
      await _startupStep(
        'map_data',
        () => ref.read(mapDataProvider.notifier).load(),
      );
    });
  }

  Future<void> _startupStep(String tag, Future<void> Function() step) async {
    if (!mounted) {
      return;
    }
    try {
      await step();
    } catch (error, stack) {
      logAppError(tag, error, stack);
    }
  }

  @override
  void dispose() {
    _exitWindow?.cancel();
    super.dispose();
  }

  void _onBackPressed() {
    if (_exitWindow?.isActive ?? false) {
      _exitWindow!.cancel();
      _exitWindow = null;
      unawaited(SystemNavigator.pop());
      return;
    }
    _exitWindow = Timer(homeExitBackWindow, () => _exitWindow = null);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(context.l10n.homeBackHint),
          duration: homeExitBackWindow,
        ),
      );
  }

  /// Official alert level relevant to the territory on the map.
  String? _relevantLevel(OfficialAlertState alerts, MapDataState mapData) {
    return relevantOfficialLevelFor(
      alerts.alerts,
      states: mapData.states,
      communities: mapData.communities,
      selectedStateId: mapData.selectedStateId,
      selectedCommunityId: mapData.selectedCommunityId,
    );
  }

  /// Live `official-alert.updated` changes are announced; a snapshot only
  /// primes the announcer with the level it shows.
  void _onOfficialAlertsChanged(OfficialAlertState next) {
    final annunciator = ref.read(officialAlertAnnunciatorProvider);
    final level = _relevantLevel(next, ref.read(mapDataProvider));
    if (next.fromSnapshot) {
      annunciator.prime(level);
      return;
    }
    unawaited(
      annunciator.onLevel(level, ref.read(notificationPreferencesProvider)),
    );
  }

  /// Loaded geometry or another selected region changes which alerts are
  /// relevant without any alert changing: the announcer is primed with the
  /// level now shown, so an alert that already existed is not announced.
  void _onMapDataChanged(MapDataState next) {
    ref
        .read(officialAlertAnnunciatorProvider)
        .prime(_relevantLevel(ref.read(officialAlertsProvider), next));
  }

  /// Manual refresh (pull down or the refresh button). A failure is logged
  /// and reported in a snack bar.
  Future<void> _refresh() async {
    try {
      await ref.read(officialAlertsProvider.notifier).resync();
      ref.invalidate(currentThreatsProvider);
      ref.invalidate(currentInfoProvider);
      await ref.read(mapDataProvider.notifier).refresh();
      await _refreshSnapshots();
    } catch (error, stack) {
      logAppError('home_refresh', error, stack);
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(context.l10n.homeRefreshFailed)));
    }
  }

  Future<void> _refreshSnapshots() async {
    await Future.wait([
      ref.read(currentThreatsProvider.future),
      ref.read(currentInfoProvider.future),
    ]);
  }

  /// A saved region change refreshes threats, info and the map through
  /// savedRegionProvider; only notification preferences are reloaded here.
  Future<void> _openSettings() async {
    await Navigator.of(context).pushNamed(SettingsPage.route);
    if (!mounted) {
      return;
    }
    await _startupStep(
      'notification_preferences',
      () => ref.read(notificationPreferencesProvider.notifier).reload(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    ref.watch(liveUpdatesProvider);
    final mapData = ref.watch(mapDataProvider);
    final layout = ref.watch(mapLayoutProvider);
    final outline = ref.watch(countryOutlineProvider);
    final threats = ref.watch(currentThreatsProvider);
    final infoEvents = ref.watch(currentInfoProvider);
    final officialState = ref.watch(officialAlertsProvider);
    final preferences = ref.watch(notificationPreferencesProvider);
    final threatTypes =
        ref.watch(threatTypeCatalogProvider).valueOrNull ?? const [];
    final officialFills = officialState.alerts;
    final catalog = officialState.catalog;
    final relevantOfficial = relevantOfficialAlerts(
      alerts: officialFills,
      mapRegions: officialRelevanceRegions(
        states: mapData.states,
        communities: mapData.communities,
        selectedStateId: mapData.selectedStateId,
        selectedCommunityId: mapData.selectedCommunityId,
      ),
      communityId: mapData.selectedCommunityId,
    );
    ref.listen<OfficialAlertState>(
      officialAlertsProvider,
      (_, next) => _onOfficialAlertsChanged(next),
    );
    ref.listen<MapDataState>(
      mapDataProvider,
      (_, next) => _onMapDataChanged(next),
    );
    final officialStripTypes = officialAlertStripTypes(
      relevantOfficial,
      catalog: catalog,
    );
    final visibleThreats = threats.maybeWhen(
      data: (items) => visibleThreatEvents(items, preferences),
      orElse: () => const <ThreatEvent>[],
    );
    final visibleInfo = infoEvents.maybeWhen(
      data: (items) => visibleInfoEvents(items, preferences),
      orElse: () => const <InfoEvent>[],
    );
    final nationwideThreats = [
      for (final event in visibleThreats)
        if (event.isNationwide) event,
    ];
    final localThreats = [
      for (final event in visibleThreats)
        if (!event.isNationwide) event,
    ];
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) {
          _onBackPressed();
        }
      },
      child: Scaffold(
        appBar: AppBar(
          title: Row(
            children: [
              Flexible(
                child: Text(
                  mapData.title ?? l10n.appTitle,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (officialStripTypes.isNotEmpty) ...[
                const SizedBox(width: 10),
                OfficialAlertTitleIcons(
                  types: officialStripTypes,
                  catalog: catalog,
                ),
              ],
              if (nationwideThreats.isNotEmpty) ...[
                const SizedBox(width: 10),
                NationwideThreatIcons(events: nationwideThreats),
              ],
            ],
          ),
          actions: [
            IconButton(
              tooltip: l10n.homeRefreshTooltip,
              onPressed: _refresh,
              icon: const Icon(Icons.refresh),
            ),
            IconButton(
              tooltip: l10n.homeSettingsTooltip,
              onPressed: () => _openSettings(),
              icon: const Icon(Icons.settings),
            ),
          ],
        ),
        body: Column(
          children: [
            if (ref.watch(notificationPreferencesLoadFailedProvider))
              PreferencesLoadFailedBanner(
                onRetry: () => _startupStep(
                  'notification_preferences',
                  () => ref
                      .read(notificationPreferencesProvider.notifier)
                      .reload(),
                ),
              ),
            Expanded(
              child: RefreshIndicator(
                onRefresh: _refresh,
                child: ResizableMapPanel(
                  heightFraction: layout.heightFraction,
                  collapsed: layout.collapsed,
                  onHeightFractionEnd: (fraction) {
                    unawaited(
                      ref
                          .read(mapLayoutProvider.notifier)
                          .commitHeight(fraction),
                    );
                  },
                  onCollapsedChanged: (collapsed) {
                    unawaited(
                      ref
                          .read(mapLayoutProvider.notifier)
                          .commitCollapsed(collapsed),
                    );
                  },
                  map: Stack(
                    children: [
                      if (mapData.hasUsableGeometry)
                        TerritoryMap(
                          states: mapData.states,
                          communities: mapData.communities,
                          selectedStateId: mapData.selectedStateId,
                          selectedCommunityId: mapData.selectedCommunityId,
                          officialFills: officialFills,
                          officialCatalog: catalog,
                          clusters: threatClustersFor(localThreats, [
                            ...mapData.communities,
                            ...mapData.contextCommunities,
                            ...mapData.states,
                          ], catalog: threatTypes),
                          fitBounds: mapData.fitBounds,
                        )
                      else
                        MapFallback(
                          phase: mapData.phase,
                          geometry: outline.asData?.value,
                          onRetry: () {
                            ref.invalidate(countryOutlineProvider);
                            unawaited(
                              ref.read(mapDataProvider.notifier).load(),
                            );
                          },
                        ),
                      ImpreciseThreatOverlay(events: localThreats),
                    ],
                  ),
                  content: threats.when(
                    data: (_) => ThreatPanel(
                      events: visibleThreats,
                      infoEvents: visibleInfo,
                      hasOfficialAlert: relevantOfficial.isNotEmpty,
                      threatTypeLabel: (type) => threatTypeLabel(
                        threatTypes,
                        type,
                        fallback: l10n.threatTypeUnknown,
                      ),
                    ),
                    error: (error, _) => ThreatPanelError(
                      message: l10n.hazardsLoadFailed,
                      onRetry: _refresh,
                    ),
                    loading: () =>
                        const Center(child: CircularProgressIndicator()),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A slim notice that the notification settings could not be loaded, with a
/// retry; the rest of the home screen stays usable.
class PreferencesLoadFailedBanner extends StatelessWidget {
  const PreferencesLoadFailedBanner({super.key, required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.errorContainer,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
        child: Row(
          children: [
            Icon(
              Icons.notifications_off_outlined,
              color: scheme.onErrorContainer,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                context.l10n.homePreferencesLoadFailed,
                style: TextStyle(color: scheme.onErrorContainer),
              ),
            ),
            TextButton(
              onPressed: onRetry,
              child: Text(context.l10n.commonRetry),
            ),
          ],
        ),
      ),
    );
  }
}
