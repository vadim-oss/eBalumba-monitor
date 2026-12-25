import 'dart:math' as math;

import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/region_map.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_controller.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_notifier.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/presentation/pinned_save_bar.dart';
import 'package:ebalumba_front/features/settings/presentation/searchable_region_select.dart';
import 'package:ebalumba_front/features/settings/presentation/settings_snack_bars.dart';
import 'package:ebalumba_front/features/settings/presentation/travel_resilience_tile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Minimum height of the region map; it grows to fill the free space.
const regionMapMinHeight = 180.0;

class RegionSettingsPage extends ConsumerStatefulWidget {
  const RegionSettingsPage({
    super.key,
    this.confirmLabel,
    this.showScaffold = true,
    this.onCompleted,
  });

  static const route = '/settings/region';

  /// Label of the save button; defaults to "Save changes".
  final String? confirmLabel;
  final bool showScaffold;

  /// Called after a successful save instead of closing the page.
  final VoidCallback? onCompleted;

  @override
  ConsumerState<RegionSettingsPage> createState() => _RegionSettingsPageState();
}

class _RegionSettingsPageState extends ConsumerState<RegionSettingsPage> {
  var _mapCollapsed = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(regionSettingsProvider.notifier).load();
    });
  }

  Future<void> _confirmFollow(bool enabled) async {
    if (!enabled) {
      await ref.read(regionSettingsProvider.notifier).setFollowEnabled(false);
      return;
    }
    final accepted = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.l10n.travelTitle),
        content: Text(context.l10n.travelConsent),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(context.l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(context.l10n.travelEnable),
          ),
        ],
      ),
    );
    if (accepted == true && mounted) {
      await ref.read(regionSettingsProvider.notifier).setFollowEnabled(true);
    }
  }

  Future<void> _save() async {
    final saved = await ref.read(regionSettingsProvider.notifier).save();
    if (!saved || !mounted) {
      return;
    }
    showSavedSnackBar(context);
    final onCompleted = widget.onCompleted;
    if (onCompleted != null) {
      onCompleted();
    } else {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final editor = ref.watch(regionSettingsProvider);
    ref.listen<SettingsMessage?>(
      regionSettingsProvider.select((state) => state.message),
      (previous, next) {
        if (next != null && next != previous) {
          showSettingsMessage(context, next);
        }
      },
    );
    final saveBar = PinnedSaveBar(
      label: widget.confirmLabel ?? context.l10n.commonSaveChanges,
      busy: editor.busy,
      onPressed: editor.canSave ? _save : null,
    );
    final body = _RegionBody(
      editor: editor,
      mapCollapsed: _mapCollapsed,
      onToggleMap: () => setState(() => _mapCollapsed = !_mapCollapsed),
      onDetect: () =>
          ref.read(regionSettingsProvider.notifier).detectCurrentRegion(),
      onFollow: _confirmFollow,
    );
    if (!widget.showScaffold) {
      return Column(
        children: [
          Expanded(child: body),
          saveBar,
        ],
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(context.l10n.settingsRegionTitle)),
      body: body,
      bottomNavigationBar: saveBar,
    );
  }
}

const _mapBottomPadding = 16.0;

class _RegionBody extends ConsumerWidget {
  const _RegionBody({
    required this.editor,
    required this.mapCollapsed,
    required this.onToggleMap,
    required this.onDetect,
    required this.onFollow,
  });

  final RegionSettingsState editor;
  final bool mapCollapsed;
  final VoidCallback onToggleMap;
  final VoidCallback onDetect;
  final ValueChanged<bool> onFollow;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = findRegionById(editor.states, editor.stateId);
    return CustomScrollView(
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
          sliver: SliverList.list(
            children: [
              Text(
                l10n.settingsRegionTitle,
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              FilledButton.tonal(
                key: const Key('region-detect'),
                onPressed: editor.busy || editor.detecting ? null : onDetect,
                child: editor.detecting
                    ? Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: 12),
                          Text(l10n.regionDetecting),
                        ],
                      )
                    : Text(l10n.regionDetect),
              ),
              if (editor.foundLabel != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(editor.foundLabel!),
                ),
              const SizedBox(height: 16),
              SearchableRegionSelect(
                label: l10n.regionStateLabel,
                items: editor.states,
                selectedId: editor.stateId,
                enabled: !editor.desiredFollow,
                onSelected: (id) {
                  if (id == null) {
                    ref.read(regionSettingsProvider.notifier).clearState();
                  } else {
                    ref.read(regionSettingsProvider.notifier).selectState(id);
                  }
                },
              ),
              const SizedBox(height: 12),
              SearchableRegionSelect(
                label: l10n.regionCommunityLabel,
                items: editor.communities,
                selectedId: editor.communityId,
                enabled: editor.stateId != null && !editor.desiredFollow,
                wholeLabel: l10n.regionWholeState,
                onSelected: (id) => ref
                    .read(regionSettingsProvider.notifier)
                    .selectCommunity(id),
              ),
              if (editor.desiredFollow)
                Padding(
                  key: const Key('region-follow-hint'),
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    l10n.regionFollowHint,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
              const SizedBox(height: 8),
              SwitchListTile(
                key: const Key('region-follow-switch'),
                contentPadding: EdgeInsets.zero,
                value: editor.desiredFollow,
                onChanged: editor.busy || editor.detecting ? null : onFollow,
                title: Text(l10n.regionFollowTitle),
                subtitle: Text(l10n.regionFollowSubtitle),
              ),
              if (editor.desiredFollow &&
                  editor.savedLocationMode == LocationMode.followLocation &&
                  editor.serviceState == TravelServiceState.suspendedBySystem)
                Row(
                  children: [
                    Expanded(child: Text(l10n.travelPaused)),
                    TextButton(
                      onPressed: editor.busy
                          ? null
                          : () => ref
                                .read(regionSettingsProvider.notifier)
                                .resumeTravel(),
                      child: Text(l10n.travelResume),
                    ),
                  ],
                ),
              if (editor.desiredFollow && editor.travelLastUpdate != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    l10n.travelLastUpdate(
                      formatEventTime(editor.travelLastUpdate!, seconds: false),
                    ),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ),
              if (editor.desiredFollow) const TravelResilienceTile(),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: onToggleMap,
                  child: Text(
                    mapCollapsed ? l10n.regionShowMap : l10n.regionHideMap,
                  ),
                ),
              ),
            ],
          ),
        ),
        if (!mapCollapsed)
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, _mapBottomPadding),
            // The map takes the space left above the pinned save bar, but
            // never less than [regionMapMinHeight]; then the page scrolls.
            sliver: SliverLayoutBuilder(
              builder: (context, constraints) {
                final free =
                    constraints.viewportMainAxisExtent -
                    constraints.precedingScrollExtent -
                    _mapBottomPadding;
                return SliverToBoxAdapter(
                  child: SizedBox(
                    key: const Key('region-map'),
                    height: math.max(regionMapMinHeight, free),
                    child: _map(context, ref, state),
                  ),
                );
              },
            ),
          )
        else
          const SliverToBoxAdapter(child: SizedBox(height: _mapBottomPadding)),
      ],
    );
  }

  Widget _map(BuildContext context, WidgetRef ref, AdminRegion? state) {
    if (editor.loading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (editor.states.isNotEmpty &&
        editor.states.every((item) => item.geometry == null)) {
      return Center(child: Text(context.l10n.regionNoGeometry));
    }
    final official = ref.watch(officialAlertsProvider);
    return TerritoryMap(
      states: editor.states,
      communities: editor.communities,
      selectedStateId: editor.stateId,
      selectedCommunityId: editor.communityId,
      officialFills: official.alerts,
      officialCatalog: official.catalog,
      fitBounds: state?.geometry?.bounds(),
      onRegionTap: editor.desiredFollow
          ? null
          : (region) {
              if (region.isState) {
                ref
                    .read(regionSettingsProvider.notifier)
                    .selectState(region.id);
                return;
              }
              ref
                  .read(regionSettingsProvider.notifier)
                  .selectCommunity(region.id);
            },
    );
  }
}
