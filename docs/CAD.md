# Rysunek CAD bez AutoCAD-a

Działkowiec zapisuje koncepcję jako `koncepcja.dxf`. DXF to otwarty zapis rysunku, który czyta prawie każdy program CAD, także darmowy.

## Najprościej: w oknie rozmowy

Widok koncepcji w rozmowie ma przełącznik **3D / Z góry / Rysunek CAD**. W trybie CAD można przesuwać i powiększać rysunek, włączać warstwy, mierzyć odległości z przyciąganiem do narożników i pobrać plik DXF. Ten sam widok jest w pliku `model-3d.html` z raportu, więc działa też bez asystenta.

Obcy plik DXF, na przykład od geodety, obejrzysz w [przeglądarce na stronie projektu](https://wisniabobo.github.io/dzialkowiec-mcp/cad.html). Plik nie opuszcza Twojego komputera.

## Darmowe programy

| Program | System | Do czego |
| --- | --- | --- |
| [LibreCAD](https://librecad.org) | Windows, macOS, Linux | rysunek 2D, najprostszy na początek |
| [QCAD Community](https://qcad.org) | Windows, macOS, Linux | rysunek 2D, wygodne wymiarowanie |
| [FreeCAD](https://www.freecad.org) | Windows, macOS, Linux | model 3D, otwiera też `koncepcja.ifc` |
| [QGIS](https://qgis.org) | Windows, macOS, Linux | rysunek na tle map i ortofotomapy |

We wszystkich wystarczy **Plik → Otwórz** (w QGIS: **Warstwa → Dodaj warstwę → Dodaj warstwę wektorową**). Jeśli po otwarciu widać puste tło, użyj dopasowania widoku do rysunku (w LibreCAD „Auto Zoom”): rysunek leży w prawdziwych współrzędnych, daleko od zera.

## Co jest w pliku

Rysunek jest w metrach, w układzie **PL-2000** (strefa jak dla położenia działki), czyli w tym samym, w którym geodeta oddaje mapę do celów projektowych. Obie mapy wczytane razem trafiają na swoje miejsce. Zgodność z ewidencją sprawdziliśmy we wszystkich czterech strefach: różnica jest mniejsza niż 1 cm.

| Warstwa | Zawartość |
| --- | --- |
| `DZIALKA` | granica działki |
| `GRANICA_ZABUDOWY` | obszar, w którym może stanąć budynek |
| `BUDYNKI`, `KONDYGNACJE` | koncepcja, liczba kondygnacji i cofnięte ostatnie piętro |
| `GARAZ_PODZIEMNY` | garaż i zjazd |
| `MIEJSCA_POSTOJOWE`, `JEZDNIE`, `DOJSCIA` | komunikacja na działce |
| `PLAC_ZABAW`, `ODPADY`, `DRZEWA` | reszta terenu |
| `SASIEDZI`, `DROGI` | otoczenie |
| `WYMIARY`, `OPISY` | wymiary i podpisy |

Raport zawiera też `koncepcja.ifc` (Archicad, Revit, FreeCAD, BIMvision), `koncepcja.glb` (Blender, SketchUp) i `koncepcja.geojson` (QGIS).

## Projekt architekta z powrotem do Działkowca

Narzędzie `sprawdz_projekt` czyta DXF od architekta i liczy PUM, wskaźniki oraz przepisy dla budynku, który naprawdę narysowano. W rozmowie:

> Sprawdź projekt z pliku ~/Pobrane/koncepcja.dxf, analiza 1a2b3c, 4 kondygnacje.

- Obrys budynku powinien być zamkniętą polilinią. Warstwę można wskazać, a gdy jej nie podasz, program szuka jej po nazwie (budynek, obrys, zabudowa).
- Rozpoznawane są układy PL-2000 i PL-1992. Rysunek w innym układzie zostanie odrzucony z wyjaśnieniem, a nie przesunięty po cichu.
- Plik DWG trzeba najpierw zapisać jako DXF. Zrobi to architekt albo darmowy [ODA File Converter](https://www.opendesign.com/guestfiles/oda_file_converter).
