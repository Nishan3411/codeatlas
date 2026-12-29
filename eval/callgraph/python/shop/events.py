import functools
import logging

log = logging.getLogger(__name__)  # -> external


def traced(fn):
    @functools.wraps(fn)
    def wrapper(*args):
        log.info("call")  # -> external
        return fn(*args)  # -> none

    return wrapper


@traced
def publish(topic):
    def deliver(handler):
        return handler(topic)  # -> none

    return [deliver(h) for h in HANDLERS]  # -> shop/events.py::publish.deliver


HANDLERS = []


class EventBus:
    def emit(self, name):
        self.publish(name)  # -> shop/events.py::EventBus.publish

    def publish(self, name):
        publish(name)  # -> shop/events.py::publish
