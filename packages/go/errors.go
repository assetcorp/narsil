package narsil

import (
	"encoding/json"
	"errors"
	"fmt"
)

const (
	CodeClientConnectionFailed = "CLIENT_CONNECTION_FAILED"
	CodeClientRequestTimeout   = "CLIENT_REQUEST_TIMEOUT"
	CodeClientRequestAborted   = "CLIENT_REQUEST_ABORTED"
	CodeClientInvalidResponse  = "CLIENT_INVALID_RESPONSE"
	CodeClientTaskTimeout      = "CLIENT_TASK_TIMEOUT"
)

const (
	codeNodeNotReady  = "NODE_NOT_READY"
	codeDocNotFound   = "DOC_NOT_FOUND"
	codeTaskNotFound  = "TASK_NOT_FOUND"
	codeNotFound      = "NOT_FOUND"
	codeConfigInvalid = "CONFIG_INVALID"
)

type Error struct {
	Code    string
	Message string
	Details map[string]any
	Status  int
	cause   error
}

func (e *Error) Error() string {
	return e.Code + ": " + e.Message
}

func (e *Error) Unwrap() error {
	return e.cause
}

func ErrorCode(err error) string {
	var failure *Error
	if errors.As(err, &failure) {
		return failure.Code
	}
	return ""
}

func newError(code, message string, details map[string]any, cause error) *Error {
	if details == nil {
		details = map[string]any{}
	}
	return &Error{Code: code, Message: message, Details: details, cause: cause}
}

func configInvalid(format string, values ...any) *Error {
	return newError(codeConfigInvalid, fmt.Sprintf(format, values...), nil, nil)
}

func invalidResponse(message string, details map[string]any) *Error {
	return newError(CodeClientInvalidResponse, message, details, nil)
}

type errorEnvelope struct {
	Error *struct {
		Code    *string         `json:"code"`
		Message *string         `json:"message"`
		Details json.RawMessage `json:"details"`
	} `json:"error"`
}

func envelopeOf(body []byte) (code, message string, details map[string]any, ok bool) {
	var envelope errorEnvelope
	if json.Unmarshal(body, &envelope) != nil || envelope.Error == nil {
		return "", "", nil, false
	}
	if envelope.Error.Code == nil || envelope.Error.Message == nil {
		return "", "", nil, false
	}
	details = map[string]any{}
	if len(envelope.Error.Details) > 0 {
		var decoded map[string]any
		if json.Unmarshal(envelope.Error.Details, &decoded) == nil && decoded != nil {
			details = decoded
		}
	}
	return *envelope.Error.Code, *envelope.Error.Message, details, true
}

func envelopeCode(body []byte) string {
	code, _, _, ok := envelopeOf(body)
	if !ok {
		return ""
	}
	return code
}

func errorFromBody(status int, body []byte, url string) *Error {
	code, message, details, ok := envelopeOf(body)
	if !ok {
		failure := invalidResponse(
			fmt.Sprintf("The server answered HTTP %d without a Narsil error envelope", status),
			map[string]any{"url": url, "status": status},
		)
		failure.Status = status
		return failure
	}
	details["status"] = status
	failure := newError(code, message, details, nil)
	failure.Status = status
	return failure
}
