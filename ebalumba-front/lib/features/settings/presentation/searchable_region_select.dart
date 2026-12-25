import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:flutter/material.dart';

/// Mobile bottom sheet picker used on Android and Windows.
class SearchableRegionSelect extends StatelessWidget {
  const SearchableRegionSelect({
    super.key,
    required this.label,
    required this.items,
    required this.selectedId,
    required this.onSelected,
    this.enabled = true,
    this.wholeLabel,
  });

  final String label;
  final List<AdminRegion> items;
  final String? selectedId;
  final ValueChanged<String?> onSelected;
  final bool enabled;
  final String? wholeLabel;

  @override
  Widget build(BuildContext context) {
    final selected = findRegionById(items, selectedId);
    final shown =
        selected?.displayName ??
        (selectedId == null && wholeLabel != null
            ? wholeLabel!
            : context.l10n.commonNotSelected);
    final canClear =
        enabled &&
        (selected != null || wholeLabel == null && selectedId != null);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 4),
        InkWell(
          onTap: enabled ? () => _open(context) : null,
          child: InputDecorator(
            decoration: InputDecoration(
              enabled: enabled,
              border: const OutlineInputBorder(),
              contentPadding: const EdgeInsets.only(left: 12),
              suffixIcon: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (canClear)
                    IconButton(
                      tooltip: context.l10n.regionSelectClear,
                      onPressed: () => onSelected(null),
                      icon: const Icon(Icons.close),
                    ),
                  IconButton(
                    tooltip: context.l10n.regionSelectOpen,
                    onPressed: enabled ? () => _open(context) : null,
                    icon: const Icon(Icons.arrow_drop_down),
                  ),
                ],
              ),
            ),
            child: Text(shown, maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        ),
      ],
    );
  }

  Future<void> _open(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) {
        return _RegionSheet(
          title: label,
          items: items,
          selectedId: selectedId,
          wholeLabel: wholeLabel,
          onSelected: (id) {
            Navigator.of(context).pop();
            onSelected(id);
          },
        );
      },
    );
  }
}

class _RegionSheet extends StatefulWidget {
  const _RegionSheet({
    required this.title,
    required this.items,
    required this.selectedId,
    required this.wholeLabel,
    required this.onSelected,
  });

  final String title;
  final List<AdminRegion> items;
  final String? selectedId;
  final String? wholeLabel;
  final ValueChanged<String?> onSelected;

  @override
  State<_RegionSheet> createState() => _RegionSheetState();
}

class _RegionSheetState extends State<_RegionSheet> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final query = _query.trim().toLowerCase();
    final filtered = [
      for (final item in widget.items)
        if (query.isEmpty || item.displayName.toLowerCase().contains(query))
          item,
    ];
    final showWhole =
        widget.wholeLabel != null &&
        (query.isEmpty || widget.wholeLabel!.toLowerCase().contains(query));
    final height = MediaQuery.sizeOf(context).height * 0.7;
    return SafeArea(
      child: SizedBox(
        height: height,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: TextField(
                autofocus: true,
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search),
                  hintText: context.l10n.regionSelectSearch,
                  border: const OutlineInputBorder(),
                ),
                onChanged: (value) => setState(() => _query = value),
              ),
            ),
            Expanded(
              child: ListView(
                children: [
                  if (showWhole)
                    ListTile(
                      selected: widget.selectedId == null,
                      title: Text(widget.wholeLabel!),
                      onTap: () => widget.onSelected(null),
                    ),
                  for (final item in filtered)
                    ListTile(
                      selected: item.id == widget.selectedId,
                      title: Text(item.displayName),
                      onTap: () => widget.onSelected(item.id),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
