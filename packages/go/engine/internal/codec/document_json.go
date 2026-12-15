package codec

import (
	"bytes"
	"encoding/json"
	"errors"
)

var errDocumentJSONObject = errors.New("a document is decoded from a JSON object")

func appendJSONValue(destination []byte, value any) ([]byte, error) {
	switch typed := value.(type) {
	case *Document:
		return appendJSONDocument(destination, typed)
	case []any:
		destination = append(destination, '[')
		var err error
		for at, element := range typed {
			if at > 0 {
				destination = append(destination, ',')
			}
			if destination, err = appendJSONValue(destination, element); err != nil {
				return destination, err
			}
		}
		return append(destination, ']'), nil
	}
	encoded, err := json.Marshal(value)
	return append(destination, encoded...), err
}

func appendJSONDocument(destination []byte, document *Document) ([]byte, error) {
	if document == nil {
		return append(destination, "null"...), nil
	}
	destination = append(destination, '{')
	first := true
	for key, value := range HeldEntries(document) {
		if !first {
			destination = append(destination, ',')
		}
		first = false
		name, err := json.Marshal(key)
		if err != nil {
			return destination, err
		}
		destination = append(append(destination, name...), ':')
		if destination, err = appendJSONValue(destination, value); err != nil {
			return destination, err
		}
	}
	return append(destination, '}'), nil
}

func (d Document) MarshalJSON() ([]byte, error) {
	return appendJSONDocument(nil, &d)
}

func readJSONValue(decoder *json.Decoder) (any, error) {
	token, err := decoder.Token()
	if err != nil {
		return nil, err
	}
	delimiter, opens := token.(json.Delim)
	if !opens {
		return token, nil
	}
	if delimiter == '{' {
		nested := NewDocument()
		return nested, readJSONObject(decoder, nested.writable())
	}
	list := []any{}
	for decoder.More() {
		element, err := readJSONValue(decoder)
		if err != nil {
			return nil, err
		}
		list = append(list, element)
	}
	_, err = decoder.Token()
	return list, err
}

func readJSONObject(decoder *json.Decoder, state *documentState) error {
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return err
		}
		key, _ := token.(string)
		value, err := readJSONValue(decoder)
		if err != nil {
			return err
		}
		state.put(key, value)
	}
	_, err := decoder.Token()
	return err
}

func (d *Document) UnmarshalJSON(data []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	if token == nil {
		return nil
	}
	if delimiter, opens := token.(json.Delim); !opens || delimiter != '{' {
		return errDocumentJSONObject
	}
	state := d.writable()
	state.markChanged()
	state.entries, state.positions = nil, nil
	return readJSONObject(decoder, state)
}
