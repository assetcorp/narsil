package cursor

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"math"
	"unicode/utf8"

	"github.com/assetcorp/narsil/packages/go/engine/internal/codec"
	"github.com/assetcorp/narsil/packages/go/engine/internal/model"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
	"github.com/assetcorp/narsil/packages/go/engine/internal/text"
)

const mergedVersion = 1

type MergedCursor struct {
	PageCursor
	Source int
}

func boundLocal(q model.QueryParams) boundValue {
	var b boundMapBuilder
	b.put("term", nonEmptyString(q.Term))
	b.put("fields", stringList(q.Fields))
	b.put("filters", boundFiltersOf(q.Filters))
	b.put("boost", boundBoostOf(q.Boost))
	if bm25SetsValue(q.BM25) {
		b.put("bm25", boundBM25Of(q.BM25))
	}
	b.put("scoring", nonEmptyString(string(q.Scoring)))
	b.put("minScore", optionalNumber(q.MinScore))
	b.put("termMatch", boundTermMatchOf(q.TermMatch))
	b.put("tolerance", optionalInteger(q.Tolerance))
	b.put("prefixLength", optionalInteger(q.PrefixLength))
	b.put("prefix", trueWhenSet(q.Prefix))
	b.put("partialWords", trueWhenSet(q.PartialWords))
	b.put("exact", trueWhenSet(q.Exact))
	b.put("mode", nonEmptyString(string(q.Mode)))
	b.put("vector", boundVectorOf(q.Vector))
	return b.value()
}

func boundMerge(merge model.MergeOptions) boundValue {
	var b boundMapBuilder
	b.put("ranking", nonEmptyString(string(merge.Ranking)))
	b.put("k", optionalInteger(merge.K))
	if merge.Sort != nil {
		fields := make([]boundValue, len(merge.Sort))
		for i, field := range merge.Sort {
			mode := text.SortModeOf(text.SortDirection(field.Direction), text.SortMode(field.Mode))
			fields[i] = stringList([]string{field.Field, string(field.Direction), string(mode)})
		}
		b.put("sort", listValue(fields))
	}
	b.put("hybrid", boundHybridOf(merge.Hybrid))
	if merge.Rerank != nil {
		b.put("rerank", boundRerankOf(merge.Rerank))
	}
	if merge.Pinned != nil {
		pins := make([]boundValue, len(merge.Pinned))
		for i, pin := range merge.Pinned {
			var entry boundMapBuilder
			entry.put("index", stringValue(pin.Index))
			entry.put("docId", stringValue(pin.DocID))
			entry.put("position", numberValue(float64(pin.Position)))
			pins[i] = entry.value()
		}
		b.put("pinned", listValue(pins))
	}
	return b.value()
}

func MergedBinding(searches []model.SearchTarget, identities []string, merge model.MergeOptions) (string, error) {
	targets := make([]boundValue, len(searches))
	for i, item := range searches {
		var fields boundMapBuilder
		for common, local := range item.FieldMap {
			fields.put(common, stringValue(local))
		}
		targets[i] = listValue([]boundValue{stringValue(item.Index), stringValue(identities[i]), fields.value(),
			numberValue(item.Weight.Or(1)), boundLocal(item.Query)})
	}
	stream := bindingHash{payload: []byte{}}
	stream.writeValue(listValue([]boundValue{stringValue("multi-search"), numberValue(mergedVersion), listValue(targets), boundMerge(merge)}))
	if len(stream.payload) > model.MaxMultiInputBytes {
		return "", narsilerr.New(narsilerr.CodeSearchWorkCapExceeded, "The merged cursor binding exceeds the request budget", nil)
	}
	digest := sha256.Sum256(stream.payload)
	return hex.EncodeToString(digest[:]), nil
}

func mergedMembers(encoded string) (map[string]jsonValue, bool) {
	if len(encoded) > maxCursorLength {
		return nil, false
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || !utf8.Valid(raw) || codec.EncodeBase64(raw) != encoded {
		return nil, false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	first, err := decoder.Token()
	if err != nil || first != json.Delim('{') {
		return nil, false
	}
	members := make(map[string]jsonValue)
	for decoder.More() {
		token, err := decoder.Token()
		key, ok := token.(string)
		if err != nil || !ok || len(members) >= 6 {
			return nil, false
		}
		if _, exists := members[key]; exists {
			return nil, false
		}
		var field json.RawMessage
		if decoder.Decode(&field) != nil {
			return nil, false
		}
		value, valid := parseJSON(string(field))
		if !valid {
			return nil, false
		}
		members[key] = value
	}
	last, err := decoder.Token()
	return members, err == nil && last == json.Delim('}') && len(bytes.TrimSpace(raw[decoder.InputOffset():])) == 0
}

func mergedScore(v jsonValue) (float64, bool) {
	if v.kind == jsonNumber {
		return v.number, isFinite(v.number)
	}
	if v.kind == jsonString {
		switch v.text {
		case "Infinity":
			return math.Inf(1), true
		case "-Infinity":
			return math.Inf(-1), true
		case "NaN":
			return math.NaN(), true
		}
	}
	return 0, false
}

func DecodeMerged(encoded, binding string, sources, fields, pins int) (MergedCursor, error) {
	bad := invalidCursor(encoded, "invalid merged search cursor")
	values, ok := mergedMembers(encoded)
	d := values["d"]
	if !ok || values["m"].kind != jsonNumber || values["m"].number != mergedVersion || values["q"].kind != jsonString || values["q"].text != binding || d.kind != jsonNumber || !isSafeInteger(d.number) || d.number < 1 {
		return MergedCursor{}, bad
	}
	page := MergedCursor{PageCursor: PageCursor{Binding: binding, Depth: int(d.number)}}
	if len(values) == 3 && page.Depth <= pins {
		return page, nil
	}
	i, a := values["i"], values["a"]
	if len(values) != 6 || i.kind != jsonNumber || !isSafeInteger(i.number) || i.number < 0 || i.number >= float64(sources) ||
		a.kind != jsonString || a.text == "" || text.ExceedsCodePoints(a.text, maxCursorAnchorCodePoints) {
		return MergedCursor{}, bad
	}
	page.Anchor, page.Source = a.text, int(i.number)
	if fields > 0 {
		keys, err := decodeSortKey(values["k"], encoded)
		if err != nil || len(keys) != fields {
			return MergedCursor{}, bad
		}
		page.SortKey = keys
	} else {
		score, valid := mergedScore(values["s"])
		if !valid {
			return MergedCursor{}, bad
		}
		page.Score = model.Some(score)
	}
	return page, nil
}

func EncodeMerged(page MergedCursor) (string, error) {
	if page.Depth > maxSafeInteger || text.ExceedsCodePoints(page.Anchor, maxCursorAnchorCodePoints) {
		return "", invalidCursor("", "the merged anchor exceeds the cursor limits")
	}
	payload := []byte(`{"m":1,"q":`)
	payload = appendJSONString(payload, page.Binding)
	payload = text.AppendNumber(append(payload, `,"d":`...), float64(page.Depth))
	if page.Anchor != "" {
		payload = text.AppendNumber(append(payload, `,"i":`...), float64(page.Source))
		payload = appendJSONString(append(payload, `,"a":`...), page.Anchor)
		if page.SortKey != nil {
			payload = append(payload, `,"k":[`...)
			for i, key := range page.SortKey {
				if i != 0 {
					payload = append(payload, ',')
				}
				payload = appendJSONSortValue(payload, key)
			}
			payload = append(payload, ']')
		} else {
			payload = append(payload, `,"s":`...)
			score := page.Score.Or(0)
			if isFinite(score) {
				payload = text.AppendNumber(payload, score)
			} else {
				payload = appendJSONString(payload, text.FormatNumber(score))
			}
		}
	}
	encoded := codec.EncodeBase64(append(payload, '}'))
	if len(encoded) > maxCursorLength {
		return "", invalidCursor("", "the merged cursor is too long")
	}
	return encoded, nil
}
