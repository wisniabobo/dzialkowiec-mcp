# Jak to liczy i jak często się myli

Ten opis jest dla kogoś, kto chce sprawdzić wynik, a nie uwierzyć w niego na słowo. Każda liczba w odpowiedzi ma jedno z czterech źródeł i narzędzie mówi, które: **plan**, **przepis**, **dane** z rejestrów albo **założenie**.

## Od działki do koncepcji

1. **Działka.** Granice z ewidencji gruntów, sąsiedzi i użytki z rejestru, drogi i budynki z OpenStreetMap, a gdy ten milczy, budynki z ewidencji. Działki, które się stykają, są liczone razem. Rozdzielone drogą albo cudzym gruntem – osobno.
2. **Plan i limity.** Najpierw pytanie, czy w ogóle jest tu [plan miejscowy](#czy-jest-plan-miejscowy), potem [odczyt limitów z uchwały](#limity-z-uchwały). Bez planu zostają wartości z planu ogólnego. Gdy plan jest, a limitów nie znamy, program nie liczy: każda liczba metrów byłaby zgadywaniem.
3. **Miejsce na budynek.** Od każdego boku odejmowana jest wymagana odległość, zależna od tego, co leży po drugiej stronie, od liczby kondygnacji i od okien w ścianie.
4. **Układ.** Program sprawdza kierunki najdłuższych boków, kilka głębokości budynku, odstępy, bryły proste, narożne i załamane wzdłuż granicy, a przy domach także liczbę i położenie. Zostawia układy najlepsze i różne od siebie.
5. **Teren.** Dla najlepszych układów rysuje stanowiska, drogi manewrowe, zjazd do garażu, dojścia, plac zabaw, śmietnik i zieleń. Gdy coś się nie mieści, skraca budynek i próbuje znowu. Wariant bez miejsca na wymagany parking albo zieleń nie jest pokazywany.
6. **Słońce i cień.** Dla każdej elewacji liczy godziny słońca w równonoc i sprawdza, czy nowy budynek nie zabiera światła sąsiadom.
7. **Powierzchnia.** Dopiero z gotowej bryły wychodzi PUM.

## Czy jest plan miejscowy

Rejestr Urbanistyczny jest niepełny, a serwisy gmin odpowiadają „brak wyniku” także tam, gdzie na działce leży rysunek planu. Dlatego plan rozpoznają trzy niezależne dowody:

1. akt w Rejestrze Urbanistycznym,
2. opis z serwisu gminy,
3. rysunek planu na krajowej mapie, dokładnie na tej działce.

„Nie ma planu” pada dopiero wtedy, gdy wszystkie trzy zgodnie milczą. Gdy rysunek kończy się tuż przed działką, program pyta serwis gminy o punkt po drugiej stronie granicy: jeśli tam odpowiada, jego cisza na działce jest wiarygodna. Gdy serwis zwraca błąd, wynik brzmi „nieustalone”, a nie „brak”.

Sprawdziliśmy to na 84 działkach z 28 miast i gmin. Plan ma 61 z nich. Sam rejestr zna 36, reszta wyszła z danych gmin i z rysunku. Siedem trzeba dokończyć wzrokiem na rysunku, czterech nie dało się ustalić, bo milczały serwery.

## Limity z uchwały

Program bierze z rejestru wszystkie uchwały składające się na plan, od najnowszej, i szuka zapisów terenu po symbolu. Odczytuje intensywność, powierzchnię zabudowy, zieleń, wysokość, kondygnacje i parking, a przy każdej liczbie zostawia zdanie, z którego pochodzi. Wykrywa też zakaz stawiania budynków. Bywa schowany na końcu: w Opolu teren 2U ma intensywność 2,0 i wysokość 21 m, a kilka punktów dalej zakaz lokalizacji budynków.

Czego nie robi:

- nie zgaduje z tabel, które po wyjęciu z PDF-a tracą wiersze i kolumny,
- nie bierze liczb z projektu uchwały ani ze skanu rozpoznanego z błędami; czat dostaje wtedy obraz strony,
- limit, który obowiązuje tylko w strefie z rysunku, podaje osobno,
- gdy dwie liczby sobie przeczą, na przykład sześć kondygnacji w 3,5 m, nie podaje żadnej.

### Jak często się myli

Najuczciwszy sprawdzian to uchwały z gmin, na których program nie był pisany. Losowaliśmy z nich tereny i każdą odczytaną liczbę porównywaliśmy z tekstem.

| Ślepa próba | Uchwał | Dobrych wartości |
| --- | --- | --- |
| 1 | 7 | 59 z 68 |
| 2 | 3 | 10 z 14 |
| 3 | 9 | 69 z 85 |
| 4 | 6 | 28 z 49 |
| 5 | 13 | 66 z 74 |
| 6 | 3 | 60 z 60 |

Po każdej próbie poprawialiśmy przyczyny, więc następna mierzy już lepszy program. Najgorzej poszła czwarta: Opole pisze plan kartami terenów, a Sanok udostępnia źle rozpoznany skan. Jedno i drugie jest dziś obsłużone, ale kolejna gmina może znów pisać po swojemu. **Zakładaj, że co dziesiąta liczba może być zła, i porównaj ją ze zdaniem obok.** Ostatnie słowo ma uchwała.

Na 21 działkach z Krakowa, z limitami przepisanymi ręcznie, zgadzają się wszystkie 94 wartości. Stałym testem jest 79 terenów z 41 miejscowości, z prawdziwym tekstem uchwał: [test/dane/uchwaly.json](../test/dane/uchwaly.json).

## Przepisy, które pilnują układu

Warunki techniczne z 20 listopada 2026 r. (Dz.U. 2026 poz. 1579).

| Co | Wartość | Podstawa |
| --- | --- | --- |
| ściana z oknami od granicy | 4 m, a w bloku powyżej 4 kondygnacji 5 m | § 11 ust. 1–2 |
| ściana bez okien od granicy | 3 m, odpowiednio 4 m; w granicy tylko, gdy plan pozwala | § 11 |
| wąska działka pod dom | 1,5 m, gdy nie mieści się na niej kwadrat 16 × 16 m | § 11 ust. 3 |
| hala powyżej 1000 m² od cudzych domów | 30 m | § 11 ust. 9 |
| wolny kąt przed oknem | 60°, najwyżej 35 m | § 12 |
| miejsca postojowe od okien i granic | 7 i 3 m do 10 miejsc, 10 i 6 m powyżej | § 16 |
| śmietnik | 10 m od okien, 3 m od granicy | § 20 |
| zieleń, gdy plan milczy | 30%, w śródmieściu 20% (budynki wielorodzinne) | § 32 |
| plac zabaw | od 21 mieszkań | § 33–34 |
| słońce w mieszkaniu | 3 godziny w równonoc, w śródmieściu 1,5 | § 56 |
| odległość od innych budynków i lasu | 8 m, od lasu 12 m | § 283 |
| odległość od jezdni | 6–50 m zależnie od kategorii drogi | ustawa o drogach publicznych, art. 43 |

Pełna lista aktów z linkami jest w [src/law/zrodla.ts](../src/law/zrodla.ts), a wartości w [src/law/wt.ts](../src/law/wt.ts).

## Od powierzchni całkowitej do PUM

PUM nie powstaje z jednego mnożnika. Od powierzchni po obrysie odejmowane są:

- ściany zewnętrzne z ociepleniem (0,43 m wzdłuż całego obwodu),
- klatki, windy i wejścia (jedna klatka na około 18 m długości, 30 m² z windą na każdej kondygnacji),
- rowerownia i pomieszczenia techniczne, gdy nie ma garażu,
- ściany wewnętrzne i szachty (7,5% reszty),
- cofnięcie ostatniej kondygnacji w budynkach od 7 pięter.

Wartości nie pochodzą z podręcznika. Dopasowano je do budynków, w których z transakcji znana jest powierzchnia co najmniej 90% mieszkań.

## Wariant maksymalny

Zwykłe warianty pokazują budynek, jaki się w Polsce stawia. `MAKS` odpowiada na inne pytanie: ile da się legalnie upchnąć. Obniża kondygnację do 2,8 m, zbliża szczyty bez okien do granicy, wydłuża garaż, liczy zielony dach do bilansu zieleni, przyjmuje małe mieszkania. Przy każdym chwycie jest przepis i cena, którą się płaci. Wariant, który łamie choć jeden sprawdzany warunek, odpada.

## Na czym się uczył

| Dane | Ile |
| --- | --- |
| transakcje z Rejestru Cen Nieruchomości | 3 115 488 |
| obrysy budynków z BDOT10k | 5 756 063 |
| decyzje z rejestru pozwoleń na budowę | 2 892 567 |
| bloki z niemal kompletem mieszkań | 5 545 (250 946 lokali) |
| nowe mieszkania od deweloperów | 572 908 |
| domy ze znaną powierzchnią | 34 734 |

To nie jest sieć neuronowa. Z danych wyliczono parametry, które można przeczytać i sprawdzić: [src/engine/wzorce.json](../src/engine/wzorce.json). Skrypty, które pobierają dane i liczą wszystko od nowa, są w katalogu [nauka](../nauka/README.md).

## Dokładność

### Cały wynik: działka → układ → PUM

Porównanie z prawdziwymi budynkami. Narzędzie dostaje działkę i limity, które stojący blok naprawdę wykorzystał, a kształt i powierzchnię ustala samo.

| 163 działki z blokami sprzedawanymi od 2010 r. | |
| --- | --- |
| typowa różnica (mediana) | 9,8% |
| dwie trzecie wyników | do 16% |
| w granicach 10% / 20% | 52% / 77% |
| przesunięcie | +3,4% |
| największe pomyłki | −43% i +59% |

Działki nie są wybrane. Zostały z 403 bloków z kompletem danych, po odrzuceniu tych, których działki już nie ma w ewidencji (78), które stoją na kilku działkach (71) albo na terenie całego osiedla (66), i tych bez obrysu (25). Większość jest z Krakowa i Lublina, bo tylko niektóre powiaty publikują dane, które da się połączyć. Wszystkie wyniki: [nauka/porownanie.csv](../nauka/porownanie.csv).

### Od uchwały do PUM

21 bloków z Krakowa, przy których plan obowiązywał, zanim sprzedano pierwsze mieszkanie. Limity pochodzą z uchwały, a nie z budynku. Tam, gdzie inwestor wykorzystał co najmniej 85% dopuszczonej intensywności (15 bloków), typowa różnica to 12%. Tabela jest w [przyklad.pdf](../przyklad.pdf), limity z numerami uchwał w [nauka/plany.json](../nauka/plany.json).

### Sam model powierzchni

Gdy znany jest obrys i liczba kondygnacji, a pytanie brzmi tylko „ile z tego jest PUM”:

| Budynki | Próba | Typowa różnica | Dwie trzecie |
| --- | --- | --- | --- |
| bloki | 3000 | 6,6% | do 11,2% |
| domy | 2000 | 8,8% | do 13,3% |

Dla biur, sklepów i hal rejestry nie pozwalają zmierzyć błędu pojedynczego budynku. Wynik mieści się w środkowej połowie tego, co stoi w Polsce, i narzędzie mówi o tym wprost.

### Kiedy myli się najbardziej

- **Budynek długą ścianą w granicy.** Narzędzie proponuje w granicy tylko szczyty bez okien.
- **Bryły o zmiennej głębokości i wysokości.** Układ składa się ze skrzydeł o stałej głębokości i jednej wysokości.
- **Dużo usług albo garaż nadziemny.** Prawdziwe PUM jest wtedy dużo mniejsze niż powierzchnia budynku, a rejestr nie mówi dlaczego.
- **Starsze budynki przy granicy.** Do 2026 r. obowiązywały inne odległości.

## Czego nie robi

Nie zastępuje mapy do celów projektowych, badań gruntu, warunków przyłączenia, księgi wieczystej ani projektu. Nie widzi linii zabudowy, jeśli jest tylko na rysunku planu: trzeba ją podać. Nie zna planów inwestycyjnych, które nie trafiły jeszcze do rejestrów.
