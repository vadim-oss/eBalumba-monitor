import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/settings/presentation/searchable_region_select.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('search, scroll, clear, and disabled community field', (
    tester,
  ) async {
    String? selectedStateId = 'eastmarch';
    String? community = 'ash';
    final stateItems = [
      for (var index = 0; index < 40; index++)
        AdminRegion(
          id: 'state-$index',
          name: index == 3 ? 'Eastmarch' : 'State $index',
          type: 'STATE',
        ),
    ];
    final communities = [
      for (var index = 0; index < 40; index++)
        AdminRegion(
          id: 'community-$index',
          name: index == 7 ? 'Ashford' : 'Community $index',
          type: 'COMMUNITY',
        ),
    ];

    Future<void> pump() {
      return tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) {
                return ListView(
                  children: [
                    SearchableRegionSelect(
                      label: 'State',
                      items: stateItems,
                      selectedId: selectedStateId,
                      onSelected: (id) => setState(() {
                        selectedStateId = id;
                        community = null;
                      }),
                    ),
                    SearchableRegionSelect(
                      label: 'Community',
                      items: communities,
                      selectedId: community,
                      enabled: selectedStateId != null,
                      wholeLabel: 'Whole state',
                      onSelected: (id) => setState(() => community = id),
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      );
    }

    await tester.binding.setSurfaceSize(const Size(1280, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await pump();

    expect(find.byType(DropdownButton<String>), findsNothing);
    await tester.tap(find.byTooltip('Open list').first);
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'east');
    await tester.pump();
    expect(find.text('Eastmarch'), findsOneWidget);
    expect(find.text('State 1'), findsNothing);

    await tester.enterText(find.byType(TextField), '');
    await tester.pump();
    await tester.scrollUntilVisible(
      find.text('State 39'),
      300,
      scrollable: find.byType(Scrollable).last,
    );
    expect(find.text('State 39'), findsOneWidget);
    await tester.tap(find.text('State 39'));
    await tester.pumpAndSettle();
    expect(community, isNull);

    await tester.tap(find.byTooltip('Clear'));
    await tester.pump();
    expect(selectedStateId, isNull);

    await tester.tap(find.text('Community'));
    await tester.pump();
    expect(find.text('Search'), findsNothing);

    selectedStateId = 'state-3';
    community = 'community-7';
    await pump();
    await tester.tap(find.byTooltip('Open list').last);
    await tester.pumpAndSettle();
    expect(find.text('Whole state'), findsOneWidget);
    await tester.tap(find.text('Whole state'));
    await tester.pumpAndSettle();
    expect(community, isNull);
  });
}
