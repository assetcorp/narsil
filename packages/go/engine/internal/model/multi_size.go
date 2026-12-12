package model

import (
	"reflect"
	"strconv"

	"github.com/assetcorp/narsil/packages/go/engine/internal/codec"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
)

func MultiFits(value any, remaining *int) bool {
	return measure(reflect.ValueOf(value), remaining, 0)
}

func chargeString(s string, remaining *int) bool {
	*remaining -= len(s) + 2
	if *remaining < 0 {
		return false
	}
	for i := range len(s) {
		switch s[i] {
		case '"', '\\', '\b', '\f', '\n', '\r', '\t':
			*remaining--
		default:
			if s[i] < 32 {
				*remaining -= 5
			}
		}
	}
	return *remaining >= 0
}

func measure(value reflect.Value, remaining *int, depth int) bool {
	*remaining -= 2
	if depth > MaxMultiDepth || *remaining < 0 {
		return false
	}
	if !value.IsValid() {
		return true
	}
	if value.CanInterface() && value.Type() == reflect.TypeFor[*Document]() {
		for key, field := range codec.HeldEntries(value.Interface().(*Document)) {
			if !chargeString(key, remaining) {
				return false
			}
			if !measure(reflect.ValueOf(field), remaining, depth+1) {
				return false
			}
		}
		return *remaining >= 0
	}
	if value.CanInterface() && value.Type() == reflect.TypeFor[Optional[any]]() {
		return measure(reflect.ValueOf(value.Interface().(Optional[any]).Or(nil)), remaining, depth+1)
	}
	var buf [32]byte
	switch value.Kind() {
	case reflect.Interface, reflect.Pointer:
		if !value.IsNil() {
			return measure(value.Elem(), remaining, depth+1)
		}
	case reflect.Struct:
		for i := range value.NumField() {
			field := value.Type().Field(i)
			if field.Name == "cause" && value.Type() == reflect.TypeFor[narsilerr.Error]() {
				continue
			}
			*remaining -= len(field.Name) + 3
			if !measure(value.Field(i), remaining, depth+1) {
				return false
			}
		}
	case reflect.Map:
		if value.Len() > *remaining/4 {
			return false
		}
		iter := value.MapRange()
		for iter.Next() {
			if !measure(iter.Key(), remaining, depth+1) || !measure(iter.Value(), remaining, depth+1) {
				return false
			}
		}
	case reflect.Slice, reflect.Array:
		if value.Len() > *remaining/2 {
			return false
		}
		for i := range value.Len() {
			if !measure(value.Index(i), remaining, depth+1) {
				return false
			}
		}
	case reflect.String:
		return chargeString(value.String(), remaining)
	case reflect.Float32, reflect.Float64:
		*remaining -= len(strconv.AppendFloat(buf[:0], value.Float(), 'g', -1, value.Type().Bits()))
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		*remaining -= len(strconv.AppendInt(buf[:0], value.Int(), 10))
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		*remaining -= len(strconv.AppendUint(buf[:0], value.Uint(), 10))
	default:
		*remaining -= 5
	}
	return *remaining >= 0
}

func CheckMultiResponse(value any, remaining *int) error {
	if !measure(reflect.ValueOf(value), remaining, 0) {
		return narsilerr.New(narsilerr.CodeSearchResponseTooLarge, "The multi-search response exceeds the byte limit", nil)
	}
	return nil
}
