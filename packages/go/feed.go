package narsil

import (
	"net/http"
	"time"
)

type FeedTarget struct {
	URL        string
	Header     http.Header
	HTTPClient *http.Client
}

func (c *Client) ChangeFeedTarget(index string) (FeedTarget, error) {
	order := c.transport.pool.order(time.Now())
	if len(order) == 0 {
		return FeedTarget{}, configInvalid("The client holds no server address")
	}
	entry := order[0]
	c.transport.pool.took(entry)
	return FeedTarget{
		URL:        entry.base + "/indexes/" + escapePathSegment(index) + "/changes/feed",
		Header:     c.transport.headers.Clone(),
		HTTPClient: c.transport.client,
	}, nil
}

func NewError(code, message string, details map[string]any, cause error) *Error {
	return newError(code, message, details, cause)
}

func ResponseError(status int, body []byte, url string) *Error {
	return errorFromBody(status, body, url)
}
